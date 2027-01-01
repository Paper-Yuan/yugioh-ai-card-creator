package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

//go:embed assets/modules.json assets/version.txt
var assets embed.FS

type moduleMeta struct {
	ID       string `json:"id"`
	Category string `json:"category"`
}

var (
	appVersion  string
	modulesRaw  []byte
	modules     []json.RawMessage
	moduleMetas []moduleMeta
)

func loadAssets() {
	version, err := assets.ReadFile("assets/version.txt")
	if err != nil {
		log.Fatalf("read version: %v", err)
	}
	appVersion = strings.TrimSpace(string(version))

	modulesRaw, err = assets.ReadFile("assets/modules.json")
	if err != nil {
		log.Fatalf("read modules: %v", err)
	}
	if err := json.Unmarshal(modulesRaw, &modules); err != nil {
		log.Fatalf("parse modules: %v", err)
	}
	moduleMetas = make([]moduleMeta, len(modules))
	for i, raw := range modules {
		if err := json.Unmarshal(raw, &moduleMetas[i]); err != nil {
			log.Fatalf("parse module meta %d: %v", i, err)
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, body []byte) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func writeJSONValue(w http.ResponseWriter, status int, v any) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		http.Error(w, "Internal Server Error", http.StatusInternalServerError)
		return
	}
	writeJSON(w, status, bytes.TrimRight(buf.Bytes(), "\n"))
}

// 与 server.ts 的 detectLocalCdb 保持相同的探测顺序
func detectLocalCdb() string {
	appData := os.Getenv("APPDATA")
	localAppData := os.Getenv("LOCALAPPDATA")
	checkPaths := []string{
		`D:\ygopro\cards.cdb`,
		`E:\ygopro\cards.cdb`,
		`C:\ygopro\cards.cdb`,
		`D:\YGOPro\cards.cdb`,
		`E:\YGOPro\cards.cdb`,
		`D:\mdpro3\cdb\cards.cdb`,
		`E:\mdpro3\cdb\cards.cdb`,
		`C:\mdpro3\cdb\cards.cdb`,
		filepath.Join(appData, "MyCardLibrary", "cards.cdb"),
		filepath.Join(localAppData, "mdpro3", "cdb", "cards.cdb"),
		`C:\Program Files\ygopro\cards.cdb`,
		`C:\Program Files (x86)\ygopro\cards.cdb`,
	}
	for _, p := range checkPaths {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

func isIncludedCategory(category string, allowed []string) bool {
	for _, c := range allowed {
		if category == c {
			return true
		}
	}
	return false
}

// 与 getModulesForCardType 的分类过滤规则一致
func modulesForCardType(cardType int) []json.RawMessage {
	var allowed []string
	switch {
	case cardType&0x1 != 0:
		allowed = []string{"summon", "search", "destroy", "draw", "damage", "negate", "stat_change", "banish", "effect"}
	case cardType&0x2 != 0:
		allowed = []string{"search", "destroy", "draw", "damage", "stat_change", "summon", "banish", "effect"}
	case cardType&0x4 != 0:
		allowed = []string{"destroy", "negate", "damage", "banish", "stat_change", "effect"}
	default:
		return modules
	}
	out := make([]json.RawMessage, 0, len(modules))
	for i, raw := range modules {
		if isIncludedCategory(moduleMetas[i].Category, allowed) {
			out = append(out, raw)
		}
	}
	return out
}

func joinRawArray(items []json.RawMessage) []byte {
	var buf bytes.Buffer
	buf.WriteByte('[')
	for i, item := range items {
		if i > 0 {
			buf.WriteByte(',')
		}
		buf.Write(item)
	}
	buf.WriteByte(']')
	return buf.Bytes()
}

type healthResponse struct {
	Status       string `json:"status"`
	Timestamp    string `json:"timestamp"`
	ModulesCount int    `json:"modulesCount"`
	Version      string `json:"version"`
}

type detectLocalResponse struct {
	Found bool   `json:"found"`
	Path  string `json:"path,omitempty"`
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSONValue(w, http.StatusOK, healthResponse{
		Status:       "ok",
		Timestamp:    time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		ModulesCount: len(modules),
		Version:      appVersion,
	})
}

func handleDetectLocalYgopro(w http.ResponseWriter, r *http.Request) {
	if p := detectLocalCdb(); p != "" {
		writeJSONValue(w, http.StatusOK, detectLocalResponse{Found: true, Path: p})
		return
	}
	writeJSONValue(w, http.StatusOK, detectLocalResponse{Found: false})
}

func handleLocalCdb(w http.ResponseWriter, r *http.Request) {
	p := detectLocalCdb()
	if p == "" {
		writeJSONValue(w, http.StatusNotFound, map[string]any{"error": "Local cards.cdb not found"})
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeFile(w, r, p)
}

func handleModules(w http.ResponseWriter, r *http.Request) {
	if rawType := r.URL.Query().Get("cardType"); rawType != "" {
		if cardType, err := strconv.Atoi(rawType); err == nil && cardType != 0 {
			writeJSON(w, http.StatusOK, joinRawArray(modulesForCardType(cardType)))
			return
		}
	}
	writeJSON(w, http.StatusOK, modulesRaw)
}

func handleModuleByID(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	for i, meta := range moduleMetas {
		if meta.ID == id {
			writeJSON(w, http.StatusOK, modules[i])
			return
		}
	}
	writeJSONValue(w, http.StatusNotFound, map[string]any{"error": "Module not found"})
}

func resolvePublicDir() string {
	if dir := os.Getenv("PUBLIC_DIR"); dir != "" {
		return dir
	}
	candidates := []string{
		filepath.Join("src", "web", "public"),
		filepath.Join("..", "..", "src", "web", "public"),
	}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		for i := 0; i < 5; i++ {
			candidates = append(candidates, filepath.Join(dir, "src", "web", "public"))
			dir = filepath.Dir(dir)
		}
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && info.IsDir() {
			return c
		}
	}
	return filepath.Join("src", "web", "public")
}

func main() {
	loadAssets()

	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", handleHealth)
	mux.HandleFunc("GET /api/detect-local-ygopro", handleDetectLocalYgopro)
	mux.HandleFunc("GET /api/local-cdb", handleLocalCdb)
	mux.HandleFunc("GET /api/modules", handleModules)
	mux.HandleFunc("GET /api/modules/{id}", handleModuleByID)

	publicDir := resolvePublicDir()
	mux.Handle("/", http.FileServer(http.Dir(publicDir)))

	addr := "127.0.0.1:" + port
	log.Printf("Go PoC server listening on http://%s (public: %s, modules: %d)", addr, publicDir, len(modules))
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatal(err)
	}
}
