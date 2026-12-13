//go:build js && wasm

// Command engine-wasm exposes the KingsAuth engine to JavaScript.
//
// It installs one global, __kingsauthEngine, with:
//
//	create(configJSON, host) -> { handle, authorize, can, verifyApiKey, maintain }
//
// handle(requestJSON) and authorize(requestJSON) return Promises of JSON.
//
// The host object supplies the I/O. Every host function returns a Promise,
// which Go awaits on a channel inside the request's own goroutine.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"syscall/js"

	"github.com/kingsauth/kingsauth/engine/engine"
	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/internal/jsbridge"
)

func main() {
	js.Global().Set("__kingsauthEngine", js.ValueOf(map[string]any{
		"version":       engine.Version,
		"hostInterface": hostapi.Version,
		"create":        js.FuncOf(create),
	}))
	select {} // keep the runtime alive for callbacks
}

func create(_ js.Value, args []js.Value) any {
	if len(args) < 2 {
		panic("create(configJSON, host) needs two arguments")
	}
	var cfg engine.Config
	if err := json.Unmarshal([]byte(args[0].String()), &cfg); err != nil {
		return js.ValueOf(map[string]any{"error": "config is not valid JSON: " + err.Error()})
	}
	e, err := engine.New(cfg, jsbridge.NewHost(args[1]))
	if err != nil {
		return js.ValueOf(map[string]any{"error": err.Error()})
	}
	return js.ValueOf(map[string]any{
		"handle": js.FuncOf(func(_ js.Value, a []js.Value) any {
			reqJSON := a[0].String()
			return jsbridge.NewPromise(func() (any, error) {
				var req engine.Request
				if err := json.Unmarshal([]byte(reqJSON), &req); err != nil {
					return nil, err
				}
				resp := e.Handle(context.Background(), req)
				b, err := json.Marshal(resp)
				return string(b), err
			})
		}),
		// authorize(requestJSON) -> Promise<{principal} | {response}>, for
		// routes wallet.wasm serves.
		"authorize": js.FuncOf(func(_ js.Value, a []js.Value) any {
			reqJSON := a[0].String()
			return jsbridge.NewPromise(func() (any, error) {
				var req engine.Request
				if err := json.Unmarshal([]byte(reqJSON), &req); err != nil {
					return nil, err
				}
				p, resp := e.Authorize(context.Background(), req)
				var b []byte
				var err error
				if resp != nil {
					b, err = json.Marshal(map[string]any{"response": resp})
				} else {
					b, err = json.Marshal(map[string]any{"principal": p})
				}
				return string(b), err
			})
		}),
		// can(queryJSON) -> Promise<{allowed, reason}>, for auth.can.
		"can": js.FuncOf(func(_ js.Value, a []js.Value) any {
			qJSON := a[0].String()
			return jsbridge.NewPromise(func() (any, error) {
				var q engine.CanQuery
				if err := json.Unmarshal([]byte(qJSON), &q); err != nil {
					return nil, err
				}
				d, err := e.Can(context.Background(), q)
				if err != nil {
					return nil, err
				}
				b, err := json.Marshal(d)
				return string(b), err
			})
		}),
		// verifyApiKey(key) -> Promise<info JSON or "null">.
		"verifyApiKey": js.FuncOf(func(_ js.Value, a []js.Value) any {
			key := a[0].String()
			return jsbridge.NewPromise(func() (any, error) {
				info, err := e.VerifyAPIKey(context.Background(), key)
				if err != nil {
					return nil, err
				}
				b, err := json.Marshal(info)
				return string(b), err
			})
		}),
		// drain() -> Promise<report JSON>: posts waiting audit events to the
		// developer's log endpoint (a no-op in the main build).
		"drain": js.FuncOf(func(_ js.Value, _ []js.Value) any {
			return jsbridge.NewPromise(func() (any, error) {
				rep, err := e.Drain(context.Background())
				if err != nil {
					return nil, err
				}
				b, err := json.Marshal(rep)
				return string(b), err
			})
		}),
		// kingschatAccessToken(userId) -> Promise<{token} | {error:{code,message}}>
		"kingschatAccessToken": js.FuncOf(func(_ js.Value, a []js.Value) any {
			userID := a[0].String()
			return jsbridge.NewPromise(func() (any, error) {
				tok, err := e.KingsChatAccessToken(context.Background(), userID)
				var out any = map[string]any{"token": tok}
				if err != nil {
					code, msg := "kingschat_unavailable", err.Error()
					var ke *engine.KingsChatError
					if errors.As(err, &ke) {
						code, msg = ke.Code, ke.Message
					} else if errors.Is(err, engine.ErrNoKingsChatAccount) {
						code = "kingschat_no_account"
					}
					out = map[string]any{"error": map[string]any{"code": code, "message": msg}}
				}
				b, err := json.Marshal(out)
				return string(b), err
			})
		}),
		"maintain": js.FuncOf(func(_ js.Value, _ []js.Value) any {
			return jsbridge.NewPromise(func() (any, error) {
				rep, err := e.Maintain(context.Background())
				if err != nil {
					return nil, err
				}
				b, err := json.Marshal(rep)
				return string(b), err
			})
		}),
	})
}
