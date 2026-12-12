package engine

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The docs are what people and AI agents read first, so every route and
// every error code the engine can answer with must be in them.
func TestDocsCoverEveryRouteAndErrorCode(t *testing.T) {
	read := func(name string) string {
		b, err := os.ReadFile(filepath.Join("..", "..", "docs", name))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	routesDoc, errorsDoc := read("routes.md"), read("errors.md")

	sources, _ := filepath.Glob("*.go")
	var code strings.Builder
	for _, f := range sources {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, _ := os.ReadFile(f)
		code.Write(b)
	}
	src := code.String()

	routes := regexp.MustCompile(`method == "(GET|POST)" && route == "(/[a-z/-]+)"`).FindAllStringSubmatch(src, -1)
	routes = append(routes, []string{"", "GET", "/sign-in/oauth/{id}"}, []string{"", "GET", "/callback/{id}"})
	if len(routes) < 15 {
		t.Fatalf("found only %d routes; the pattern needs updating", len(routes))
	}
	for _, r := range routes {
		heading := regexp.MustCompile(`(?m)^### ` + r[1] + " " + regexp.QuoteMeta(r[2]) + `(\?| |$)`)
		if !heading.MatchString(routesDoc) {
			t.Errorf("docs/routes.md has no heading for %s %s", r[1], r[2])
		}
	}

	codes := regexp.MustCompile(`errorResponse\(\d+, "([a-z_]+)"`).FindAllStringSubmatch(src, -1)
	// Codes that reach the app as ?error= on a redirect.
	for _, c := range []string{"oauth_error", "oauth_token_failed", "oauth_profile_failed", "email_missing", "account_exists", "access_denied"} {
		codes = append(codes, []string{"", c})
	}
	for _, c := range codes {
		if !strings.Contains(errorsDoc, "`"+c[1]+"`") {
			t.Errorf("docs/errors.md does not list %s", c[1])
		}
	}
}
