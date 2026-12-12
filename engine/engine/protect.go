package engine

import (
	"context"
	"unicode/utf8"
)

// limit applies rate limits. Filled in with the protection step.
func (e *Engine) limit(ctx context.Context, req Request, action, account string) *Response {
	return nil
}

// checkPassword enforces the password rules before a password is stored.
func (e *Engine) checkPassword(ctx context.Context, password string) *Response {
	if n := utf8.RuneCountInString(password); n < 8 || n > 256 {
		r := errorResponse(400, "weak_password", "Use a password of at least 8 characters.")
		return &r
	}
	return nil
}
