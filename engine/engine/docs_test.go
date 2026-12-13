package engine

import (
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// The docs are part of the product. These tests fail when the code and the
// words about it disagree.

func read(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestErrorCodesMatchSource(t *testing.T) {
	re := regexp.MustCompile(`(?:errorResponse|fail)\(\s*(\d+),\s*"([a-z_]+)"`)
	used := map[string]string{}
	files, _ := os.ReadDir(".")
	for _, f := range files {
		if !strings.HasSuffix(f.Name(), ".go") || strings.HasSuffix(f.Name(), "_test.go") {
			continue
		}
		for _, m := range re.FindAllStringSubmatch(read(t, f.Name()), -1) {
			if prev, ok := used[m[2]]; ok && prev != m[1] {
				t.Errorf("code %s is used with two statuses: %s and %s", m[2], prev, m[1])
			}
			used[m[2]] = m[1]
		}
	}
	listed := map[string]string{}
	for _, c := range ErrorCodes {
		listed[c.Code] = strconv.Itoa(c.Status)
	}
	for code, status := range used {
		if listed[code] != status {
			t.Errorf("source uses %s (%s) but ErrorCodes has %q", code, status, listed[code])
		}
	}
	for code := range listed {
		if _, ok := used[code]; !ok {
			t.Errorf("ErrorCodes lists %s but nothing returns it", code)
		}
	}
}

func TestEveryRouteIsServed(t *testing.T) {
	e, _, _ := kcEngine(t, "")
	for _, r := range Routes {
		resp := e.Handle(t.Context(), Request{Method: r.Method, URL: origin + "/api/auth" + r.Path,
			Headers: map[string]string{"origin": origin}})
		if resp.Status == 404 && errCode(t, resp) == "not_found" {
			t.Errorf("%s %s is listed in Routes but not served", r.Method, r.Path)
		}
	}
}

func TestReferenceDocMatchesCode(t *testing.T) {
	doc := read(t, "../../docs/reference.md")
	llms := read(t, "../../llms.txt")

	var docRoutes, wantRoutes []string
	for _, m := range regexp.MustCompile("(?m)^\\| (GET|POST) \\| `([^`]+)` \\|").FindAllStringSubmatch(doc, -1) {
		docRoutes = append(docRoutes, m[1]+" "+m[2])
	}
	for _, r := range Routes {
		wantRoutes = append(wantRoutes, r.Method+" "+r.Path)
		if !strings.Contains(llms, r.Path) {
			t.Errorf("llms.txt does not mention %s", r.Path)
		}
	}
	sort.Strings(docRoutes)
	sort.Strings(wantRoutes)
	if strings.Join(docRoutes, ",") != strings.Join(wantRoutes, ",") {
		t.Errorf("routes in docs/reference.md differ from Routes.\n docs: %v\n code: %v", docRoutes, wantRoutes)
	}

	docCodes := map[string]string{}
	for _, m := range regexp.MustCompile("(?m)^\\| `([a-z_]+)` \\| (\\d+) \\|").FindAllStringSubmatch(doc, -1) {
		docCodes[m[1]] = m[2]
	}
	for _, c := range ErrorCodes {
		if got := docCodes[c.Code]; got != strconv.Itoa(c.Status) {
			t.Errorf("docs/reference.md lists %s with status %q, code says %d", c.Code, got, c.Status)
		}
		if !strings.Contains(llms, c.Code) {
			t.Errorf("llms.txt does not mention %s", c.Code)
		}
		delete(docCodes, c.Code)
	}
	for code := range docCodes {
		t.Errorf("docs/reference.md lists %s but the engine has no such code", code)
	}
}
