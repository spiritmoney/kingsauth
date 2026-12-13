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
const Version = "0.3.0"

// Row is one record, keyed by field name. Values are JSON-compatible:
// string, float64, bool, nil. Times are stored as Unix milliseconds.
type Row map[string]any

// Where matches records whose fields equal every given value.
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

// Message is an email handed to the developer's own provider.
type Message struct {
	To      string `json:"to"`
	Subject string `json:"subject"`
	Text    string `json:"text"`
	HTML    string `json:"html,omitempty"`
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

// SignatureCheck asks the host to verify a digital signature. The engine has
// no key material of its own; it hands over the certificate it fetched and the
// exact bytes that were signed.
type SignatureCheck struct {
	// Algorithm is "RS256": RSASSA-PKCS1-v1_5 with SHA-256.
	Algorithm string
	// Certificate is a PEM certificate. Only its public key is used.
	Certificate string
	Message     []byte
	Signature   []byte
}

// Signatures verifies signatures with the host's native crypto. It reports
// (false, nil) for a signature that does not match and an error only when the
// check itself could not run (an unsupported algorithm, an unreadable
// certificate).
type Signatures interface {
	Verify(ctx context.Context, check SignatureCheck) (bool, error)
}

// Host is everything the engine is allowed to touch.
type Host interface {
	Store() Store
	HTTP() HTTPClient
	Mail() Mailer
	Passwords() Passwords
	Signatures() Signatures
	Now() time.Time
	RandomBytes(n int) ([]byte, error)
	Log(level, msg string, fields map[string]any)
}
