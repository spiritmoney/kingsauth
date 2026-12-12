package engine

import (
	"context"
	"encoding/json"
)

// MaintainReport says what one Maintain run did.
type MaintainReport struct {
	ResetsDone int `json:"resetsDone"`
}

// Maintain does the work that is due rather than asked for: admin-assisted
// resets whose wait is over. The package calls it every hour; on platforms
// without long-running servers, call auth.maintain() from a scheduled job.
// It is safe to run from several servers at once.
func (e *Engine) Maintain(ctx context.Context) (MaintainReport, error) {
	var rep MaintainReport
	if e.cfg.Admin.Enabled {
		n, err := e.runDueResets(ctx)
		rep.ResetsDone = n
		if err != nil {
			return rep, err
		}
	}
	return rep, nil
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
