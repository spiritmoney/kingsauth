package engine

// Route is one endpoint under the base path (default /api/auth).
type Route struct {
	Method string
	Path   string
	// When is the setting that turns it on, or "" if it is always on.
	When string
}

// Routes lists every endpoint. docs/reference.md and llms.txt must list the
// same ones; a test fails when they drift.
var Routes = []Route{
	{"GET", "/ok", ""},
	{"GET", "/session", ""},
	{"POST", "/sign-up/email", "emailAndPassword"},
	{"POST", "/sign-in/email", "emailAndPassword"},
	{"POST", "/sign-out", ""},
	{"GET", "/sign-in/kingschat", "kingschat"},
	{"POST", "/callback/kingschat", "kingschat"},
	{"POST", "/kingschat/code", "kingschat"},
}

// ErrorCode is a stable error code and the HTTP status it comes with.
type ErrorCode struct {
	Code   string
	Status int
}

// ErrorCodes lists every code the engine can return. Every code used in the
// engine's source must be here, and the other way round.
var ErrorCodes = []ErrorCode{
	{"bad_request", 400},
	{"invalid_email", 400},
	{"weak_password", 400},
	{"invalid_credentials", 401},
	{"origin_not_trusted", 403},
	{"not_found", 404},
	{"internal_error", 500},
	{"storage_error", 500},
	{"kingschat_redirect_test", 400},
	{"kingschat_bad_callback", 400},
	{"kingschat_state_mismatch", 400},
	{"kingschat_state_expired", 400},
	{"kingschat_code_rejected", 401},
	{"kingschat_token_invalid", 401},
	{"kingschat_reauth_required", 401},
	{"kingschat_invalid_client", 500},
	{"kingschat_bad_response", 502},
	{"kingschat_unavailable", 502},
}
