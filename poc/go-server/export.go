package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	_ "image/jpeg"
	_ "image/png"

	_ "golang.org/x/image/webp"
)

const (
	maxExportCards = 300
	maxImageBytes  = 32 * 1024 * 1024
	maxUploadSize  = 64 * 1024 * 1024
)

var imageDataURLPattern = regexp.MustCompile(`(?i)^data:image/(png|jpe?g|webp);base64,([a-z0-9+/=]+)$`)

type exportOptions struct {
	downloadName string
	singleCard   bool
	packName     string
	faceOverride []byte
}

func decodeJSONAny(raw string) (any, error) {
	dec := json.NewDecoder(strings.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, err
	}
	return v, nil
}

func jsString(v any) string {
	switch x := v.(type) {
	case nil:
		return "null"
	case string:
		return x
	case json.Number:
		return x.String()
	case bool:
		if x {
			return "true"
		}
		return "false"
	default:
		return fmt.Sprint(x)
	}
}

func parseCardId(v any) (int64, bool) {
	var f float64
	switch x := v.(type) {
	case json.Number:
		parsed, err := x.Float64()
		if err != nil {
			return 0, false
		}
		f = parsed
	case string:
		s := strings.TrimSpace(x)
		if s == "" {
			return 0, false
		}
		parsed, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return 0, false
		}
		f = parsed
	default:
		return 0, false
	}
	if math.IsNaN(f) || math.IsInf(f, 0) || math.Trunc(f) != f || f <= 0 || f > 0xffffffff {
		return 0, false
	}
	return int64(f), true
}

// 对应 server.ts 的 readLibraryCard；id 非法时返回错误文案
func readLibraryCard(input any) (*libraryCard, string) {
	item, ok := input.(map[string]any)
	var rawId any
	if ok {
		rawId = item["id"]
	}
	id, valid := parseCardId(rawId)
	if !valid {
		return nil, fmt.Sprintf("卡片 ID 非法：%s", jsString(rawId))
	}

	merged := make(map[string]any, len(item)+5)
	for k, v := range item {
		merged[k] = v
	}
	name, _ := item["name"].(string)
	description, _ := item["description"].(string)
	typeVal := jsTruthyNumber(item["type"])
	if typeVal == 0 {
		typeVal = 33
	}
	race := jsTruthyNumber(item["race"])
	if race == 0 {
		race = 1
	}
	effectStrings, isList := item["effectStrings"].([]any)
	if !isList {
		effectStrings = []any{}
	}
	merged["id"] = id
	merged["name"] = name
	merged["description"] = description
	merged["type"] = typeVal
	merged["race"] = race
	merged["effectStrings"] = effectStrings

	return &libraryCard{
		raw:           merged,
		id:            id,
		name:          name,
		description:   description,
		typeVal:       typeVal,
		race:          race,
		effectStrings: effectStrings,
	}, ""
}

// 对应 server.ts 的 readLibraryCards；失败时返回 HTTP 状态码与错误文案
func readLibraryCards(raw string, field string) ([]*libraryCard, int, string) {
	if raw == "" {
		return nil, http.StatusBadRequest, fmt.Sprintf("缺少 %s 字段", field)
	}
	parsed, err := decodeJSONAny(raw)
	if err != nil {
		return nil, http.StatusBadRequest, fmt.Sprintf("%s 不是合法 JSON", field)
	}

	var list []any
	if field == "cards" {
		arr, ok := parsed.([]any)
		if !ok {
			return nil, http.StatusBadRequest, "cards 字段必须是卡片数组"
		}
		list = arr
	} else {
		list = []any{parsed}
	}

	if len(list) == 0 {
		return nil, http.StatusBadRequest, "没有可导出的卡片"
	}
	if len(list) > maxExportCards {
		return nil, http.StatusBadRequest, fmt.Sprintf("单次最多导出 %d 张卡片，当前 %d 张", maxExportCards, len(list))
	}

	order := make([]int64, 0, len(list))
	byID := make(map[int64]*libraryCard, len(list))
	for _, item := range list {
		card, errMsg := readLibraryCard(item)
		if errMsg != "" {
			return nil, http.StatusBadRequest, errMsg
		}
		if _, exists := byID[card.id]; !exists {
			order = append(order, card.id)
		}
		byID[card.id] = card
	}

	result := make([]*libraryCard, 0, len(order))
	for _, id := range order {
		result = append(result, byID[id])
	}
	return result, 0, ""
}

// 对应 server.ts 的 scriptForCard
func scriptForCard(card *libraryCard) string {
	if code, ok := card.hasString("scriptCode"); ok && strings.TrimSpace(code) != "" {
		return strings.TrimSpace(code)
	}
	return fmt.Sprintf(`--[[
卡片名称: %s
卡片ID: %d
说明: 卡牌库记录中没有脚本，此处为占位脚本；请在制卡器中重新生成效果脚本后再导出。
]]
local s,id,o=GetID()
function s.initial_effect(c)
end
`, card.name, card.id)
}

// 对应 server.ts 的 buildStringsConf
func buildStringsConf(cards []*libraryCard) string {
	seen := make(map[int64]bool)
	lines := []string{}
	for _, card := range cards {
		setcode := toSetcodeNumber(card.raw["setcode"])
		archetype := ""
		if v, ok := card.hasString("archetype"); ok {
			archetype = strings.TrimSpace(v)
		}
		if setcode == 0 || archetype == "" || seen[setcode] {
			continue
		}
		seen[setcode] = true
		lines = append(lines, fmt.Sprintf("!setname 0x%x %s", setcode, archetype))
	}
	if len(lines) == 0 {
		return ""
	}
	return strings.Join(lines, "\n") + "\n"
}

// 对应 input-guard.ts 的 decodeImageDataURL
func decodeImageDataURL(raw any) []byte {
	s, ok := raw.(string)
	if !ok {
		return nil
	}
	match := imageDataURLPattern.FindStringSubmatch(strings.TrimSpace(s))
	if match == nil {
		return nil
	}
	data, err := base64.StdEncoding.DecodeString(match[2])
	if err != nil || len(data) == 0 || len(data) > maxImageBytes {
		return nil
	}
	return data
}

// 对应 CardImageGenerator.transcodeToPng：解码后重新编码为 PNG
func transcodeToPng(src []byte) []byte {
	img, _, err := image.Decode(bytes.NewReader(src))
	if err != nil {
		return nil
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil
	}
	return buf.Bytes()
}

// 对应 input-guard.ts 的 sanitizePathComponent
func sanitizePathComponent(input any, fallback string) string {
	raw := jsString(input)
	raw = controlChars.ReplaceAllString(raw, "")
	raw = unsafeNameChars.ReplaceAllString(raw, "_")
	raw = whitespaceRun.ReplaceAllString(strings.TrimSpace(raw), " ")
	raw = strings.TrimSpace(raw)
	raw = multiDots.ReplaceAllString(raw, "_")
	raw = trailingDots.ReplaceAllString(raw, "")
	if raw == "" || windowsReserved.MatchString(raw) {
		return fallback
	}
	runes := []rune(raw)
	if len(runes) > 80 {
		runes = runes[:80]
	}
	return string(runes)
}

var (
	controlChars     = regexp.MustCompile(`[\x00-\x1f\x7f]`)
	unsafeNameChars  = regexp.MustCompile(`[\\/:*?"<>|]`)
	whitespaceRun    = regexp.MustCompile(`\s+`)
	multiDots        = regexp.MustCompile(`\.{2,}`)
	trailingDots     = regexp.MustCompile(`[. ]+$`)
	windowsReserved  = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])$`)
	encodeURISafeSet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()"
)

// 对应 JS encodeURIComponent（用于 Content-Disposition 的 filename*）
func encodeURIComponent(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if strings.IndexByte(encodeURISafeSet, c) >= 0 {
			b.WriteByte(c)
		} else {
			b.WriteString(fmt.Sprintf("%%%02X", c))
		}
	}
	return b.String()
}

type packMeta struct {
	Name        string `json:"name"`
	Author      string `json:"author"`
	Version     string `json:"version"`
	Description string `json:"description"`
	ID          string `json:"id"`
	CardsCount  int    `json:"cards_count"`
}

func buildPackJSON(cards []*libraryCard, packName string) []byte {
	meta := packMeta{
		Name:        packName,
		Author:      "游戏王AI制卡器",
		Version:     appVersion,
		Description: fmt.Sprintf("由卡牌库导出的扩展卡包 (共 %d 张卡片)", len(cards)),
		ID:          fmt.Sprintf("custom_pack_%d", cards[0].id),
		CardsCount:  len(cards),
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	_ = enc.Encode(meta)
	return bytes.TrimRight(buf.Bytes(), "\n")
}

// 对应 server.ts 的 streamCardPackage：先在内存里组装 ZIP，成功后再写响应头
func streamCardPackage(w http.ResponseWriter, r *http.Request, cards []*libraryCard, options exportOptions) error {
	cdbData, err := buildCDB(cards)
	if err != nil {
		return err
	}

	var zipBuf bytes.Buffer
	zw := zip.NewWriter(&zipBuf)

	addFile := func(name string, data []byte) error {
		f, err := zw.Create(name)
		if err != nil {
			return err
		}
		_, err = f.Write(data)
		return err
	}

	cdbName := "cards.cdb"
	if options.singleCard {
		cdbName = fmt.Sprintf("%d.cdb", cards[0].id)
	}
	if err := addFile(cdbName, cdbData); err != nil {
		return err
	}

	if !options.singleCard {
		packName := options.packName
		if packName == "" {
			packName = "自定义扩展卡包"
		}
		if err := addFile("pack.json", buildPackJSON(cards, packName)); err != nil {
			return err
		}
	}

	if stringsConf := buildStringsConf(cards); stringsConf != "" {
		if err := addFile("strings.conf", []byte(stringsConf)); err != nil {
			return err
		}
	}

	for _, card := range cards {
		if err := addFile(fmt.Sprintf("script/c%d.lua", card.id), []byte(scriptForCard(card))); err != nil {
			return err
		}

		var source []byte
		if options.faceOverride != nil && len(cards) == 1 {
			source = options.faceOverride
		} else {
			source = decodeImageDataURL(card.raw["imageBase64"])
		}
		if source != nil {
			if pngData := transcodeToPng(source); pngData != nil {
				if err := addFile(fmt.Sprintf("pics/%d.png", card.id), pngData); err != nil {
					return err
				}
			}
		}
	}

	if err := zw.Close(); err != nil {
		return err
	}

	asciiName := "cards_export.zip"
	if options.singleCard {
		asciiName = fmt.Sprintf("card_%d.zip", cards[0].id)
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition",
		fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, asciiName, encodeURIComponent(options.downloadName)))
	_, err = w.Write(zipBuf.Bytes())
	return err
}

func writeExportError(w http.ResponseWriter, label string, err error) {
	writeJSONValue(w, http.StatusInternalServerError, struct {
		Error   string `json:"error"`
		Message string `json:"message"`
	}{Error: label + " failed", Message: err.Error()})
}

func parseExportMultipart(w http.ResponseWriter, r *http.Request) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadSize)
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeJSONValue(w, http.StatusBadRequest, struct {
			Error string `json:"error"`
		}{Error: "无效的表单数据"})
		return false
	}
	return true
}

func handleExportSingleCard(w http.ResponseWriter, r *http.Request) {
	if !parseExportMultipart(w, r) {
		return
	}
	cards, status, errMsg := readLibraryCards(r.FormValue("card"), "card")
	if errMsg != "" {
		writeJSONValue(w, status, struct {
			Error string `json:"error"`
		}{Error: errMsg})
		return
	}

	var faceOverride []byte
	if file, _, err := r.FormFile("image"); err == nil {
		defer file.Close()
		data, readErr := io.ReadAll(io.LimitReader(file, 24*1024*1024+1))
		if readErr == nil && len(data) > 0 && len(data) <= 24*1024*1024 {
			faceOverride = data
		}
	}

	card := cards[0]
	if err := streamCardPackage(w, r, cards, exportOptions{
		singleCard:   true,
		faceOverride: faceOverride,
		downloadName: fmt.Sprintf("YGOPro_Exp_%d_%s.zip", card.id, sanitizePathComponent(card.name, "card")),
	}); err != nil {
		writeExportError(w, "Single card export", err)
	}
}

func handleExportCards(w http.ResponseWriter, r *http.Request) {
	if !parseExportMultipart(w, r) {
		return
	}
	cards, status, errMsg := readLibraryCards(r.FormValue("cards"), "cards")
	if errMsg != "" {
		writeJSONValue(w, status, struct {
			Error string `json:"error"`
		}{Error: errMsg})
		return
	}

	if err := streamCardPackage(w, r, cards, exportOptions{
		singleCard:   false,
		packName:     fmt.Sprintf("选中卡包（%d 张）", len(cards)),
		downloadName: fmt.Sprintf("yugioh_cards_selected_%d.zip", len(cards)),
	}); err != nil {
		writeExportError(w, "Cards export", err)
	}
}

// 对应 server.ts 中 /api 的跨站来源校验（非简单方法才校验）
func trustedOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		origin = r.Header.Get("Referer")
	}
	if origin == "" {
		return true
	}
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Scheme == "" {
		return false
	}
	if parsed.Scheme == "capacitor" {
		return true
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" && parsed.Scheme != "file" {
		return false
	}
	localHosts := map[string]bool{"localhost": true, "::1": true}
	if host := r.Host; host != "" {
		if h, _, err := strings.Cut(host, ":"); err {
			localHosts[strings.ToLower(h)] = true
		} else {
			localHosts[strings.ToLower(h)] = true
		}
	}
	return localHosts[strings.ToLower(parsed.Hostname())]
}

func withOriginGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api") &&
			r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			if !trustedOrigin(r) {
				writeJSONValue(w, http.StatusForbidden, struct {
					Error string `json:"error"`
				}{Error: "请求来源不可信，请通过本工具自身的页面调用该接口"})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
