package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"

	_ "modernc.org/sqlite"
)

const (
	typeMonster  = 0x1
	typePendulum = 0x1000000
	typeLink     = 0x4000000
)

var furiganaPattern = regexp.MustCompile(`\[([^\[\]]*?)[\(（][^\(\)（）]*?[\)）]\]`)

func jsNumber(raw any) float64 {
	switch v := raw.(type) {
	case nil:
		return 0
	case bool:
		if v {
			return 1
		}
		return 0
	case float64:
		return v
	case int64:
		return float64(v)
	case json.Number:
		f, err := v.Float64()
		if err != nil {
			return math.NaN()
		}
		return f
	case string:
		s := strings.TrimSpace(v)
		if s == "" {
			return 0
		}
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return math.NaN()
		}
		return f
	default:
		return math.NaN()
	}
}

func jsInt(raw any) int64 {
	f := jsNumber(raw)
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return 0
	}
	return int64(f)
}

func jsTruthyNumber(raw any) int64 {
	f := jsNumber(raw)
	if math.IsNaN(f) || f == 0 {
		return 0
	}
	return int64(f)
}

func leadingInt(s string, radix int) int64 {
	i := 0
	for i < len(s) && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r') {
		i++
	}
	sign := int64(1)
	if i < len(s) && (s[i] == '+' || s[i] == '-') {
		if s[i] == '-' {
			sign = -1
		}
		i++
	}
	var value int64
	digits := 0
	for i < len(s) {
		c := s[i]
		var d int
		switch {
		case c >= '0' && c <= '9':
			d = int(c - '0')
		case c >= 'a' && c <= 'f':
			d = int(c-'a') + 10
		case c >= 'A' && c <= 'F':
			d = int(c-'A') + 10
		default:
			d = 99
		}
		if d >= radix {
			break
		}
		value = value*int64(radix) + int64(d)
		digits++
		i++
	}
	if digits == 0 {
		return 0
	}
	return sign * value
}

// 对应 cdb-manager.ts 的 toSetcodeNumber
func toSetcodeNumber(raw any) int64 {
	switch v := raw.(type) {
	case nil:
		return 0
	case string:
		if v == "" {
			return 0
		}
		if strings.HasPrefix(strings.ToLower(v), "0x") {
			return leadingInt(v[2:], 16)
		}
		return leadingInt(v, 10)
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return 0
		}
		return int64(v)
	case int64:
		return v
	case json.Number:
		f, err := v.Float64()
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return 0
		}
		return int64(f)
	default:
		return 0
	}
}

type libraryCard struct {
	raw           map[string]any
	id            int64
	name          string
	description   string
	typeVal       int64
	race          int64
	effectStrings []any
}

func (c *libraryCard) str(key string) string {
	if v, ok := c.raw[key].(string); ok {
		return v
	}
	return ""
}

func (c *libraryCard) hasString(key string) (string, bool) {
	v, ok := c.raw[key].(string)
	return v, ok
}

func (c *libraryCard) intField(key string, def int64) int64 {
	v, ok := c.raw[key]
	if !ok || v == nil {
		return def
	}
	return jsInt(v)
}

func (c *libraryCard) buildCardText() string {
	isJa := c.str("language") == "ja"
	fullDesc := c.description
	if isJa {
		if ja, ok := c.hasString("jaDescription"); ok && ja != "" {
			fullDesc = ja
		}
	}

	if c.typeVal&typePendulum != 0 {
		pen := ""
		if isJa {
			if ja, ok := c.hasString("jaPendulumDescription"); ok && ja != "" {
				pen = ja
			}
		}
		if pen == "" {
			if v, ok := c.raw["pendulumDescription"]; ok && v != nil {
				pen, _ = v.(string)
			} else if v, ok := c.raw["pendulumEffect"]; ok && v != nil {
				pen, _ = v.(string)
			}
		}
		if pen != "" && !strings.Contains(fullDesc, "【ペンデュラム効果】") && !strings.Contains(fullDesc, "【灵摆效果】") {
			if isJa {
				fullDesc = "【ペンデュラム効果】\n" + pen + "\n【モンスター効果】\n" + fullDesc
			} else {
				fullDesc = "【灵摆效果】\n" + pen + "\n【怪兽效果】\n" + fullDesc
			}
		}
	}
	return furiganaPattern.ReplaceAllString(fullDesc, "$1")
}

func (c *libraryCard) effectStringParams() []string {
	params := make([]string, 16)
	for i := 0; i < 16; i++ {
		if i < len(c.effectStrings) {
			if s, ok := c.effectStrings[i].(string); ok {
				params[i] = s
			}
		}
	}
	return params
}

func (c *libraryCard) calculateLevel() int64 {
	if c.typeVal&typeMonster == 0 {
		return 0
	}
	scale, hasScale := c.raw["scale"]
	if c.typeVal&typePendulum != 0 && hasScale && scale != nil {
		return ((jsInt(scale) & 255) * 0x1010000) + (jsInt(c.raw["level"]) & 255)
	}
	return jsInt(c.raw["level"])
}

func (c *libraryCard) linkMarkerMask() int64 {
	list, ok := c.raw["linkMarkers"].([]any)
	if !ok {
		return c.intField("def", 0)
	}
	var mask int64
	for _, item := range list {
		mask |= jsInt(item)
	}
	return mask
}

func cdbDatasValues(c *libraryCard) []any {
	var atk, def, race, attribute int64
	if c.typeVal&typeMonster != 0 {
		atk = c.intField("atk", 0)
		if c.typeVal&typeLink != 0 {
			def = c.linkMarkerMask()
		} else {
			def = c.intField("def", 0)
		}
		race = c.race
		attribute = c.intField("attribute", 0)
	}
	return []any{
		c.id,
		3,
		c.intField("alias", 0),
		toSetcodeNumber(c.raw["setcode"]),
		c.typeVal,
		atk,
		def,
		c.calculateLevel(),
		race,
		attribute,
		c.intField("category", 0),
	}
}

func cdbTextsValues(c *libraryCard) []any {
	values := make([]any, 0, 19)
	values = append(values, c.id, c.name, c.buildCardText())
	params := c.effectStringParams()
	values = append(values, params[0], params[1], params[2], params[3], params[4], params[5], params[6], params[7],
		params[8], params[9], params[10], params[11], params[12], params[13], params[14], params[15])
	return values
}

const createDatasSQL = `
      CREATE TABLE IF NOT EXISTS datas (
        id INTEGER PRIMARY KEY,
        ot INTEGER,
        alias INTEGER,
        setcode INTEGER,
        type INTEGER,
        atk INTEGER,
        def INTEGER,
        level INTEGER,
        race INTEGER,
        attribute INTEGER,
        category INTEGER
      )
    `

const createTextsSQL = `
      CREATE TABLE IF NOT EXISTS texts (
        id INTEGER PRIMARY KEY,
        name TEXT,
        desc TEXT,
        str1 TEXT,
        str2 TEXT,
        str3 TEXT,
        str4 TEXT,
        str5 TEXT,
        str6 TEXT,
        str7 TEXT,
        str8 TEXT,
        str9 TEXT,
        str10 TEXT,
        str11 TEXT,
        str12 TEXT,
        str13 TEXT,
        str14 TEXT,
        str15 TEXT,
        str16 TEXT
      )
    `

// 对应 CDBManager.toBuffer：真实 SQLite 文件，结构与 cdb-manager.ts / client-cdb.js 一致
func buildCDB(cards []*libraryCard) ([]byte, error) {
	f, err := os.CreateTemp("", "poc-cdb-*.cdb")
	if err != nil {
		return nil, err
	}
	dbPath := f.Name()
	_ = f.Close()
	defer os.Remove(dbPath)

	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	if _, err := db.Exec(createDatasSQL); err != nil {
		return nil, err
	}
	if _, err := db.Exec(createTextsSQL); err != nil {
		return nil, err
	}

	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	datasStmt, err := tx.Prepare(`INSERT OR REPLACE INTO datas (id, ot, alias, setcode, type, atk, def, level, race, attribute, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return nil, err
	}
	textsStmt, err := tx.Prepare(`INSERT OR REPLACE INTO texts (id, name, desc, str1, str2, str3, str4, str5, str6, str7, str8, str9, str10, str11, str12, str13, str14, str15, str16) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return nil, err
	}
	for _, card := range cards {
		if _, err := datasStmt.Exec(cdbDatasValues(card)...); err != nil {
			return nil, err
		}
		if _, err := textsStmt.Exec(cdbTextsValues(card)...); err != nil {
			return nil, err
		}
	}
	_ = datasStmt.Close()
	_ = textsStmt.Close()
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	if err := db.Close(); err != nil {
		return nil, err
	}

	data, err := os.ReadFile(dbPath)
	if err != nil {
		return nil, fmt.Errorf("read cdb: %w", err)
	}
	return data, nil
}
