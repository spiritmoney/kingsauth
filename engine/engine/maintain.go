package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// RetentionConfig says how long user data is kept. A nil field takes the
// default; 0 keeps that data with no limit.
type RetentionConfig struct {
	// AuditLogDays: audit events older than this are deleted. Default 365.
	AuditLogDays *int `json:"auditLogDays"`
	// InactiveAccountDays: accounts nobody has signed in to or used for
	// this long are deleted. Default 730 (2 years).
	InactiveAccountDays *int `json:"inactiveAccountDays"`
	// InactiveWarningDays: the person is emailed this many days before
	// their unused account is deleted. Default 30.
	InactiveWarningDays *int `json:"inactiveWarningDays"`
}

const (
	defaultAuditLogDays        = 365
	defaultInactiveAccountDays = 730
	defaultInactiveWarningDays = 30
	day                        = 24 * time.Hour
	// At most this many accounts are warned or deleted in one run, so a
	// first run on an old database does not send a flood of email at once.
	maxInactivePerRun = 500
)

func intOr(p *int, def int) int {
	if p == nil {
		return def
	}
	return *p
}

func (e *Engine) checkRetentionConfig() error {
	r := &e.cfg.Retention
	audit := intOr(r.AuditLogDays, defaultAuditLogDays)
	inactive := intOr(r.InactiveAccountDays, defaultInactiveAccountDays)
	warning := intOr(r.InactiveWarningDays, defaultInactiveWarningDays)
	if audit < 0 || audit > 100*365 {
		return &ConfigError{"retention.auditLogDays", "Use a number of days, or 0 to keep the audit log with no limit."}
	}
	if inactive < 0 || inactive > 100*365 {
		return &ConfigError{"retention.inactiveAccountDays", "Use a number of days, or 0 to never delete unused accounts."}
	}
	if inactive > 0 && (warning < 1 || warning >= inactive) {
		return &ConfigError{"retention.inactiveWarningDays", "Use at least 1 day, and fewer days than inactiveAccountDays."}
	}
	r.AuditLogDays, r.InactiveAccountDays, r.InactiveWarningDays = &audit, &inactive, &warning
	return nil
}

// MaintainReport says what one Maintain run did.
type MaintainReport struct {
	ResetsDone      int `json:"resetsDone"`
	ExpiredRemoved  int `json:"expiredRemoved"`
	AuditRemoved    int `json:"auditRemoved"`
	InactiveWarned  int `json:"inactiveWarned"`
	InactiveDeleted int `json:"inactiveDeleted"`
	// DeletionsDone counts accounts deleted at their owners' request.
	DeletionsDone int `json:"deletionsDone"`
}

// Maintain does the work that is due rather than asked for: admin-assisted
// resets whose wait is over, removing expired codes and sessions, and
// keeping user data no longer than the retention settings allow. The
// package calls it every hour; on platforms without long-running servers,
// call auth.maintain() from a scheduled job. It is safe to run from
// several servers at once.
func (e *Engine) Maintain(ctx context.Context) (MaintainReport, error) {
	var rep MaintainReport
	store := e.host.Store()
	now := e.host.Now()
	if e.cfg.Admin.Enabled {
		n, err := e.runDueResets(ctx)
		rep.ResetsDone = n
		if err != nil {
			return rep, err
		}
	}
	if e.cfg.Privacy.Enabled {
		n, err := e.runDeletions(ctx)
		rep.DeletionsDone = n
		if err != nil {
			return rep, err
		}
	}
	expiring := []string{"rate_limit", "verification", "session"}
	if e.cfg.Organizations.Enabled {
		expiring = append(expiring, "org_invitation")
	}
	if e.cfg.OIDCProvider.Enabled {
		expiring = append(expiring, "oidc_token")
	}
	if e.cfg.Sentinel.Enabled {
		expiring = append(expiring, "sentinel_hit", "sentinel_block", "sentinel_state")
	}
	for _, m := range expiring {
		n, err := store.DeleteExpired(ctx, m, now)
		rep.ExpiredRemoved += n
		if err != nil {
			return rep, err
		}
	}
	if days := *e.cfg.Retention.AuditLogDays; days > 0 {
		n, err := store.DeleteBefore(ctx, "audit_event", "createdAt", now.Add(-time.Duration(days)*day))
		rep.AuditRemoved = n
		if err != nil {
			return rep, err
		}
	}
	if *e.cfg.Retention.InactiveAccountDays > 0 {
		var err error
		if rep.InactiveWarned, err = e.warnInactive(ctx); err != nil {
			return rep, err
		}
		if rep.InactiveDeleted, err = e.deleteInactive(ctx); err != nil {
			return rep, err
		}
	}
	return rep, nil
}

// touchUser records that the person is using their account, which also
// calls off a pending deletion for inactivity.
func (e *Engine) touchUser(ctx context.Context, user hostapi.Row) {
	data := hostapi.Row{"lastActiveAt": millis(e.host.Now())}
	if user["inactivityWarnedAt"] != nil {
		data["inactivityWarnedAt"] = nil
	}
	if _, err := e.host.Store().Update(ctx, "user", hostapi.Where{"id": rowString(user, "id")}, data); err != nil {
		e.host.Log("warn", "could not record activity", map[string]any{"error": err.Error()})
	}
}

// warnInactive emails people whose accounts will be deleted in
// InactiveWarningDays unless they sign in.
func (e *Engine) warnInactive(ctx context.Context) (int, error) {
	r := e.cfg.Retention
	now := e.host.Now()
	cutoff := now.Add(-time.Duration(*r.InactiveAccountDays-*r.InactiveWarningDays) * day)
	store := e.host.Store()
	rows, err := store.FindMany(ctx, "user", hostapi.Query{
		Where:  hostapi.Where{"inactivityWarnedAt": nil},
		Before: &hostapi.Before{Field: "lastActiveAt", Millis: cutoff.UnixMilli()}, OrderBy: "lastActiveAt", Limit: maxInactivePerRun,
	})
	if err != nil {
		return 0, err
	}
	deleteOn := now.Add(time.Duration(*r.InactiveWarningDays) * day)
	for _, u := range rows {
		// Mark first, so a crash cannot send the same warning twice.
		if _, err := store.Update(ctx, "user", hostapi.Where{"id": u["id"]}, hostapi.Row{"inactivityWarnedAt": millis(now)}); err != nil {
			return 0, err
		}
		e.audit(ctx, rowString(u, "id"), "user.inactive_warned", nil)
		if e.cfg.Mailer {
			e.sendMail(ctx, hostapi.Message{
				To: rowString(u, "email"), Kind: "account-inactive",
				Data:    map[string]string{"deleteAt": strconv.FormatInt(deleteOn.UnixMilli(), 10), "url": e.absolute("/")},
				Subject: "Your " + e.cfg.AppName + " account will be deleted",
				Text: fmt.Sprintf("You have not used your %s account in a long time. To protect your data, unused accounts are "+
					"deleted. Yours will be deleted in %d days.\n\nTo keep it, just sign in before then:\n\n%s\n",
					e.cfg.AppName, *r.InactiveWarningDays, e.absolute("/")),
			})
		}
	}
	return len(rows), nil
}

// deleteInactive deletes accounts unused for InactiveAccountDays whose
// owner was warned at least InactiveWarningDays ago. An account is never
// deleted without that warning, even if maintenance was off for a while.
func (e *Engine) deleteInactive(ctx context.Context) (int, error) {
	r := e.cfg.Retention
	now := e.host.Now()
	cutoff := now.Add(-time.Duration(*r.InactiveAccountDays) * day)
	warnedBy := now.Add(-time.Duration(*r.InactiveWarningDays) * day)
	store := e.host.Store()
	rows, err := store.FindMany(ctx, "user", hostapi.Query{
		Before: &hostapi.Before{Field: "lastActiveAt", Millis: cutoff.UnixMilli()}, OrderBy: "lastActiveAt", Limit: hostapi.MaxPage,
	})
	if err != nil {
		return 0, err
	}
	n := 0
	for _, u := range rows {
		if n >= maxInactivePerRun {
			break
		}
		if u["inactivityWarnedAt"] == nil || rowTime(u, "inactivityWarnedAt").After(warnedBy) {
			continue
		}
		if err := e.deleteUser(ctx, rowString(u, "id")); err != nil {
			return n, err
		}
		e.audit(ctx, rowString(u, "id"), "user.deleted_inactive", map[string]any{"lastActiveAt": u["lastActiveAt"]})
		n++
	}
	return n, nil
}

// deleteUser removes a user and everything that belongs to them. The
// database's foreign keys do the same; this also covers stores without
// them. Audit events are kept (until retention removes them).
func (e *Engine) deleteUser(ctx context.Context, userID string) error {
	store := e.host.Store()
	for _, m := range []string{"session", "account", "passkey", "two_factor", "backup_code", "account_reset", "wallet_session", "wallet_tx", "wallet", "oidc_token", "oidc_consent", "consent"} {
		if err := store.Delete(ctx, m, hostapi.Where{"userId": userID}); err != nil {
			return err
		}
	}
	if err := store.Delete(ctx, "api_key", hostapi.Where{"userId": userID, "orgId": ""}); err != nil {
		return err
	}
	if err := store.Delete(ctx, "deletion_request", hostapi.Where{"id": userID}); err != nil {
		return err
	}
	return store.Delete(ctx, "user", hostapi.Where{"id": userID})
}

// jsonValue turns stored JSON text back into a value for a response.
func jsonValue(v any) any {
	if s, ok := v.(string); ok {
		var out any
		if json.Unmarshal([]byte(s), &out) == nil {
			return out
		}
	}
	return v
}
