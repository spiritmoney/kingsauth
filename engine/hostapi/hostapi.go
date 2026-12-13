// Package hostapi defines the contract between the KingsAuth engine and the
// host package that embeds it.
//
// The engine performs no input or output of its own. Every database read and
// write, outbound HTTP call, email, clock reading and random byte goes through
// this interface, implemented by the host (the TypeScript package today, other
// language SDKs later). The interface is versioned on its own: adding a method
// is a minor change, changing or removing one is a major change.
package hostapi

import (
	"context"
	"errors"
	"time"
)

// Version is the host interface version this engine expects.
const Version = "0.10.0"

// Row is one record, keyed by field name. Values are JSON-compatible:
// string, float64, bool, nil. Times are stored as Unix milliseconds.
type Row map[string]any

// Where matches records whose fields equal every given value. A nil value
// matches a missing (NULL) field. An empty Where is refused by hosts, so a
// bug can never update or delete a whole table.
type Where map[string]any

// ErrNotFound is never returned by FindOne; a missing record is (nil, nil).
// Hosts return it from Update and Delete when no record matched.
var ErrNotFound = errors.New("hostapi: record not found")

// Store is the engine's only path to the database. Hosts map these calls to
// parameterized queries through the developer's own database library.
type Store interface {
	Create(ctx context.Context, model string, data Row) (Row, error)
	FindOne(ctx context.Context, model string, where Where) (Row, error)
	Update(ctx context.Context, model string, where Where, data Row) (Row, error)
	Delete(ctx context.Context, model string, where Where) error

	// Consume removes one matching record and returns it, atomically: when
	// two requests race for the same record, only one gets it. Used for
	// single-use codes and links. Returns (nil, nil) when nothing matched.
	Consume(ctx context.Context, model string, where Where) (Row, error)

	// Increment adds one to an integer field of the record with this id,
	// creating the record from create (with the field set to 1) when it
	// does not exist yet. Atomic. Returns the record after the change.
	Increment(ctx context.Context, model, id, field string, create Row) (Row, error)

	// DeleteExpired removes every record of the model whose expiresAt is
	// before the given time, and reports how many were removed.
	DeleteExpired(ctx context.Context, model string, before time.Time) (int, error)

	// FindMany returns the records matching the query, in order. Reads
	// only, so an empty Where is allowed here: it lists the whole model,
	// one page at a time. Added in 0.5.0.
	FindMany(ctx context.Context, model string, q Query) ([]Row, error)

	// Count reports how many records match. An empty Where counts all.
	// Added in 0.5.0.
	Count(ctx context.Context, model string, where Where) (int, error)

	// DeleteBefore removes every record of the model whose time field is
	// before the given time, and reports how many were removed. Used to
	// keep data no longer than the retention settings allow. Added in 0.6.0.
	DeleteBefore(ctx context.Context, model, field string, before time.Time) (int, error)
}

// MaxPage is the most records FindMany returns at once. Hosts cap Limit to it.
const MaxPage = 1000

// Query selects a page of records for FindMany.
type Query struct {
	Where Where `json:"where,omitempty"`
	// Before, when set, also requires Before.Field (a time field) to be
	// earlier than Before.Millis.
	Before *Before `json:"before,omitempty"`
	// OrderBy names a field; ties are broken by id. Empty means by id.
	OrderBy string `json:"orderBy,omitempty"`
	Desc    bool   `json:"desc,omitempty"`
	// Limit is the page size, 1 to MaxPage. Offset skips that many records.
	Limit  int `json:"limit"`
	Offset int `json:"offset,omitempty"`
}

// Before is a "field < time" condition, with the time in Unix milliseconds.
type Before struct {
	Field  string `json:"field"`
	Millis int64  `json:"millis"`
}

// HTTPRequest and HTTPResponse describe outbound calls, such as validating a
// KingsChat token.
type HTTPRequest struct {
	Method  string            `json:"method"`
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers,omitempty"`
	Body    string            `json:"body,omitempty"`
}

type HTTPResponse struct {
	Status  int               `json:"status"`
	Headers map[string]string `json:"headers,omitempty"`
	Body    string            `json:"body"`
}

type HTTPClient interface {
	Do(ctx context.Context, req HTTPRequest) (HTTPResponse, error)
}

// Message is an email handed to the developer's own provider. KingsAuth
// never sends mail itself. Kind names the email ("magic-link", "sign-in-otp"
// and so on) and Data holds its values ("url", "otp"), so the host can swap
// in the developer's own wording and design.
type Message struct {
	To      string            `json:"to"`
	Subject string            `json:"subject"`
	Text    string            `json:"text"`
	HTML    string            `json:"html,omitempty"`
	Kind    string            `json:"kind"`
	Data    map[string]string `json:"data,omitempty"`
}

type Mailer interface {
	Send(ctx context.Context, msg Message) error
}

// Passwords hashes and checks passwords with the host's native code.
//
// Phase 0 measured PBKDF2 at about 800 ms inside WebAssembly against about
// 80 ms natively, so slow, memory-hard hashing belongs to the host. Hashes
// are self-describing strings ("$argon2id$...", "$scrypt$...") so the
// algorithm can change without a migration; Verify reports NeedsRehash when a
// stored hash uses older settings and should be replaced after sign-in.
type Passwords interface {
	Hash(ctx context.Context, password string) (string, error)
	Verify(ctx context.Context, hash, password string) (VerifyResult, error)
}

type VerifyResult struct {
	Match       bool `json:"match"`
	NeedsRehash bool `json:"needsRehash"`
}

// Signatures checks signatures with the host's native crypto (node:crypto
// in the TypeScript package), so the engine carries no verifier of its own.
// Added in 0.7.0.
type Signatures interface {
	// Verify reports whether sig is a valid signature by publicKey over
	// data. The host hashes data with SHA-256 itself.
	//
	//	"ES256": publicKey is an uncompressed P-256 point (0x04, x, y; 65
	//	         bytes); sig is ASN.1 DER, strictly encoded.
	//	"RS256": publicKey is a PKCS #1 RSAPublicKey in DER; sig is
	//	         RSASSA-PKCS1-v1_5.
	//
	// A bad or malformed signature is (false, nil). An unknown alg or a key
	// the host cannot read is an error.
	Verify(ctx context.Context, alg string, publicKey, data, sig []byte) (bool, error)
}

// Signature algorithms for Signatures.Verify.
const (
	AlgES256 = "ES256"
	AlgRS256 = "RS256"
)

// Signer signs with a key the host keeps for the app. A host that has it
// answers from the same value as Signatures (the engine asks with a type
// assertion). The key for a label is derived from the app secret, so every
// server process of the app has the same one and nothing is stored.
// Added in 0.10.0.
type Signer interface {
	// SignES256 signs data (hashed with SHA-256 by the host) with the key
	// for label, as a 64-byte r||s signature, the form JWTs use.
	SignES256(ctx context.Context, label string, data []byte) ([]byte, error)
	// PublicKeyES256 is the key's public half as an uncompressed P-256
	// point (65 bytes).
	PublicKeyES256(ctx context.Context, label string) ([]byte, error)
}

// Policies runs the developer's own policy function, which can allow or
// deny any action after roles have had their say. Added in 0.8.0.
type Policies interface {
	Decide(ctx context.Context, q PolicyQuery) (PolicyVerdict, error)
}

// PolicyQuery is what the policy function is asked.
type PolicyQuery struct {
	// User is the person acting: id, email, name, role. Nil for an
	// organization's API key.
	User map[string]any `json:"user"`
	// APIKey is the key in use (id, name, orgId), or nil. Added in 0.9.0.
	APIKey map[string]any `json:"apiKey,omitempty"`
	Action string         `json:"action"`
	OrgID  string         `json:"orgId,omitempty"`
	UnitID string         `json:"unitId,omitempty"`
	// Resource is what the developer passed to auth.can, or what a
	// KingsAuth route acts on (such as {"memberId": "..."}).
	Resource map[string]any `json:"resource,omitempty"`
	// AllowedByRole is the answer from roles alone, and RoleReason why.
	AllowedByRole bool   `json:"allowedByRole"`
	RoleReason    string `json:"roleReason"`
	// Via is "server" (auth.can), "route" (a KingsAuth route or POST
	// /can) or "api-key".
	Via string `json:"via"`
}

// PolicyVerdict is "allow", "deny" or "" (no opinion: roles decide).
type PolicyVerdict struct {
	Decision string `json:"decision"`
	Reason   string `json:"reason"`
}

// Host is everything the engine is allowed to touch.
type Host interface {
	Store() Store
	HTTP() HTTPClient
	Mail() Mailer
	Passwords() Passwords
	Signatures() Signatures
	// Policies is nil when the developer has no policy function.
	Policies() Policies
	Now() time.Time
	RandomBytes(n int) ([]byte, error)
	Log(level, msg string, fields map[string]any)
}
