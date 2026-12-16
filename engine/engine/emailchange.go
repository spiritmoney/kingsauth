package engine

import (
	"context"
	"fmt"
	"strings"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Changing the email address of a signed-in person, in two steps: a code
// goes to the new address, and only that code changes the address. The old
// address is told, and every other session is signed out.

const changeEmailKind = "email-change"

// POST /email/change
func (e *Engine) changeEmail(ctx context.Context, req Request) Response {
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		NewEmail string `json:"newEmail"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with newEmail.")
	}
	next, ok := normalizeEmail(body.NewEmail)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	userID := rowString(user, "id")
	if next == rowString(user, "email") {
		return errorResponse(400, "same_email", "That is already your email address.")
	}
	if r := e.limit(ctx, req, "send-email", userID); r != nil {
		return *r
	}
	// The answer is the same whether or not another account has the
	// address, so this cannot be used to find out who is registered.
	taken, err := e.findUserByEmail(ctx, next)
	if err != nil {
		return e.storeError(err)
	}
	if taken == nil {
		code, err := e.newCode()
		if err != nil {
			return e.storeError(err)
		}
		ident := otpIdentifier(changeEmailKind, userID)
		if err := e.storeVerification(ctx, ident, e.keyedHash(ident, code), e.codeTTL(), map[string]string{"newEmail": next}); err != nil {
			return e.storeError(err)
		}
		e.sendMail(ctx, e.mailChangeEmailCode(next, code))
		e.audit(ctx, userID, "email.change_requested", map[string]any{"ip": clientIP(req)})
	}
	return jsonResponse(200, sentResponse)
}

// POST /email/change/confirm
func (e *Engine) confirmChangeEmail(ctx context.Context, req Request) Response {
	session, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		Code string `json:"code"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with code.")
	}
	userID := rowString(user, "id")
	ident := otpIdentifier(changeEmailKind, userID)
	pending, err := e.host.Store().FindOne(ctx, "verification", hostapi.Where{"identifier": ident})
	if err != nil {
		return e.storeError(err)
	}
	if r := e.checkOTP(ctx, changeEmailKind, userID, strings.TrimSpace(body.Code)); r != nil {
		return *r
	}
	next := rowData(pending)["newEmail"]
	if next == "" {
		return errorResponse(400, "invalid_otp", "That code is not right or has expired.")
	}
	// Somebody may have taken the address while the code was on its way.
	taken, err := e.findUserByEmail(ctx, next)
	if err != nil {
		return e.storeError(err)
	}
	if taken != nil {
		return errorResponse(400, "invalid_otp", "That code is not right or has expired.")
	}
	old := rowString(user, "email")
	if _, err := e.host.Store().Update(ctx, "user", hostapi.Where{"id": userID},
		hostapi.Row{"email": next, "emailVerified": true, "updatedAt": millis(e.host.Now())}); err != nil {
		return e.storeError(err)
	}
	// Whoever else is signed in is signed out, and links meant for the old address stop working.
	n, err := e.revokeAll(ctx, userID, rowString(session, "id"))
	if err != nil {
		return e.storeError(err)
	}
	if old != "" {
		_ = e.host.Store().Delete(ctx, "verification", hostapi.Where{"identifier": "email-verification:" + old})
		e.sendMail(ctx, e.mailEmailChanged(old, next))
	}
	e.audit(ctx, userID, "email.changed", map[string]any{"ip": clientIP(req), "sessionsEnded": n})
	user["email"] = next
	user["emailVerified"] = true
	return jsonResponse(200, map[string]any{"status": "changed", "user": publicUser(user)})
}

func (e *Engine) mailChangeEmailCode(to, code string) hostapi.Message {
	return hostapi.Message{
		To: to, Kind: "email-change-otp", Data: map[string]string{"otp": code, "expires": minutesText(e.codeTTL())},
		Subject: fmt.Sprintf("%s is your code to confirm this email for %s", code, e.cfg.AppName),
		Text:    fmt.Sprintf("Use this code to make this the email address for your %s account:\n\n%s\n\nIt works for %s. If you did not ask for it, you can ignore this email.", e.cfg.AppName, code, minutesText(e.codeTTL())),
	}
}

func (e *Engine) mailEmailChanged(to, next string) hostapi.Message {
	return hostapi.Message{
		To: to, Kind: "email-changed", Data: map[string]string{"newEmail": next},
		Subject: "The email for your " + e.cfg.AppName + " account was changed",
		Text:    fmt.Sprintf("The email address for your %s account was changed to %s. You are signed out on your other devices.\n\nIf this was you, there is nothing to do. If it was not, reset your password straight away.\n", e.cfg.AppName, next),
	}
}
