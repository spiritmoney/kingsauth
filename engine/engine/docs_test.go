package engine

import (
	"os"
	"path/filepath"
	"reflect"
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
	routes = append(routes, []string{"", "GET", "/sign-in/oauth/{id}"}, []string{"", "GET", "/callback/{id}"},
		[]string{"", "GET", "/sign-in/saml/{id}"}, []string{"", "POST", "/saml/{id}/acs"}, []string{"", "GET", "/saml/{id}/metadata"},
		[]string{"", "GET", "/.well-known/openid-configuration"}, []string{"", "POST", "/org/scim/token/create"})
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
	for _, c := range []string{"oauth_error", "oauth_token_failed", "oauth_profile_failed", "email_missing", "account_exists", "access_denied", "saml_response_invalid", "saml_unsigned", "saml_signature_invalid", "saml_issuer_mismatch", "saml_audience_mismatch", "saml_expired", "saml_replayed", "saml_rejected", "saml_domain_not_allowed"} {
		codes = append(codes, []string{"", c})
	}
	for _, c := range codes {
		if !strings.Contains(errorsDoc, "`"+c[1]+"`") {
			t.Errorf("docs/errors.md does not list %s", c[1])
		}
	}
}

// Permissions are only as good as people's understanding of them: every
// built-in permission, every option of organizations, permissions and API
// keys, and every audit event type must be in the docs.
func TestDocsCoverPermissions(t *testing.T) {
	read := func(name string) string {
		b, err := os.ReadFile(filepath.Join("..", "..", "docs", name))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	configDoc, routesDoc, llms := read("config.md"), read("routes.md"), read("llms.txt")

	for _, a := range builtinActions {
		if !strings.Contains(configDoc, "`"+a+"`") {
			t.Errorf("docs/config.md does not explain the permission %s", a)
		}
	}
	for role := range defaultRoles {
		if !strings.Contains(configDoc, "`"+role+"`") {
			t.Errorf("docs/config.md does not name the built-in role %s", role)
		}
	}
	for _, v := range []any{OrganizationsConfig{}, PermissionsConfig{}, APIKeysConfig{}, SAMLProvider{}, SCIMConfig{}, OIDCProviderConfig{}, PrivacyConfig{}, OIDCClient{}, LogDrainConfig{}, SentinelConfig{}, SentinelStuffing{}, SentinelTravel{}, SentinelHijack{}, SentinelGeo{}, KingsChatConfig{}} {
		ty := reflect.TypeOf(v)
		for i := 0; i < ty.NumField(); i++ {
			tag := strings.Split(ty.Field(i).Tag.Get("json"), ",")[0]
			if !strings.Contains(configDoc, "`"+tag+"`") {
				t.Errorf("docs/config.md does not explain %s.%s", ty.Name(), tag)
			}
		}
	}
	for _, opt := range []string{"organizations", "permissions", "apiKeys", "auth.can", "auth.verifyApiKey", "policy"} {
		if !strings.Contains(llms, opt) {
			t.Errorf("docs/llms.txt does not mention %s", opt)
		}
	}

	sources, _ := filepath.Glob("*.go")
	var src strings.Builder
	for _, f := range sources {
		if !strings.HasSuffix(f, "_test.go") {
			b, _ := os.ReadFile(f)
			src.Write(b)
		}
	}
	types := regexp.MustCompile(`e\.audit\(ctx, [^,]+, "([a-z_-]+\.[a-z_.-]*[a-z])"`).FindAllStringSubmatch(src.String(), -1)
	types = append(types, []string{"", "policy.allow"}, []string{"", "policy.deny"})
	if len(types) < 20 {
		t.Fatalf("found only %d audit event types; the pattern needs updating", len(types))
	}
	for _, ty := range types {
		if !strings.Contains(routesDoc, "`"+ty[1]+"`") {
			t.Errorf("docs/routes.md does not list the audit event type %s", ty[1])
		}
	}
}
