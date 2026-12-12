//go:build js && wasm

// Command engine-wasm exposes the KingsAuth engine to JavaScript.
//
// It installs one global, __kingsauthEngine, with:
//
//	create(configJSON, host) -> { handle(requestJSON) -> Promise<responseJSON> }
//
// The host object supplies the I/O. Every host function returns a Promise,
// which Go awaits on a channel inside the request's own goroutine.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"syscall/js"
	"time"

	"github.com/kingsauth/kingsauth/engine/engine"
	"github.com/kingsauth/kingsauth/engine/hostapi"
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
	e, err := engine.New(cfg, &jsHost{obj: args[1]})
	if err != nil {
		return js.ValueOf(map[string]any{"error": err.Error()})
	}
	return js.ValueOf(map[string]any{
		"handle": js.FuncOf(func(_ js.Value, a []js.Value) any {
			reqJSON := a[0].String()
			return newPromise(func() (any, error) {
				var req engine.Request
				if err := json.Unmarshal([]byte(reqJSON), &req); err != nil {
					return nil, err
				}
				resp := e.Handle(context.Background(), req)
				b, err := json.Marshal(resp)
				return string(b), err
			})
		}),
		"maintain": js.FuncOf(func(_ js.Value, _ []js.Value) any {
			return newPromise(func() (any, error) {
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

// newPromise runs fn in a goroutine and settles a JS Promise with its result.
func newPromise(fn func() (any, error)) js.Value {
	var executor js.Func
	executor = js.FuncOf(func(_ js.Value, a []js.Value) any {
		resolve, reject := a[0], a[1]
		go func() {
			defer executor.Release()
			v, err := fn()
			if err != nil {
				reject.Invoke(js.Global().Get("Error").New(err.Error()))
				return
			}
			resolve.Invoke(v)
		}()
		return nil
	})
	return js.Global().Get("Promise").New(executor)
}

// await blocks the current goroutine until a JS Promise settles.
func await(p js.Value) (js.Value, error) {
	done := make(chan struct{})
	var val js.Value
	var err error
	onOK := js.FuncOf(func(_ js.Value, a []js.Value) any {
		if len(a) > 0 {
			val = a[0]
		}
		close(done)
		return nil
	})
	onErr := js.FuncOf(func(_ js.Value, a []js.Value) any {
		msg := "host call failed"
		if len(a) > 0 && a[0].Truthy() {
			if m := a[0].Get("message"); m.Type() == js.TypeString {
				msg = m.String()
			}
		}
		err = errors.New(msg)
		close(done)
		return nil
	})
	defer onOK.Release()
	defer onErr.Release()
	js.Global().Get("Promise").Call("resolve", p).Call("then", onOK, onErr)
	<-done
	return val, err
}

// jsHost adapts the JS host object to hostapi.Host. Rows cross the boundary
// as JSON strings, which keeps the bridge small and the types exact.
type jsHost struct{ obj js.Value }

func (h *jsHost) call(method string, args ...any) (js.Value, error) {
	return await(h.obj.Call(method, args...))
}

func toJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func rowFrom(v js.Value) (hostapi.Row, error) {
	if v.IsNull() || v.IsUndefined() {
		return nil, nil
	}
	var r hostapi.Row
	err := json.Unmarshal([]byte(v.String()), &r)
	return r, err
}

func (h *jsHost) Store() hostapi.Store     { return h }
func (h *jsHost) HTTP() hostapi.HTTPClient { return h }

func (h *jsHost) Do(_ context.Context, req hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	v, err := h.call("httpRequest", toJSON(req))
	if err != nil {
		return hostapi.HTTPResponse{}, err
	}
	var resp hostapi.HTTPResponse
	err = json.Unmarshal([]byte(v.String()), &resp)
	return resp, err
}
func (h *jsHost) Mail() hostapi.Mailer { return h }

func (h *jsHost) Send(_ context.Context, msg hostapi.Message) error {
	_, err := h.call("sendMail", toJSON(msg))
	return err
}
func (h *jsHost) Passwords() hostapi.Passwords { return h }

func (h *jsHost) Hash(_ context.Context, password string) (string, error) {
	v, err := h.call("passwordHash", password)
	if err != nil {
		return "", err
	}
	return v.String(), nil
}

func (h *jsHost) Verify(_ context.Context, hash, password string) (hostapi.VerifyResult, error) {
	v, err := h.call("passwordVerify", hash, password)
	if err != nil {
		return hostapi.VerifyResult{}, err
	}
	return hostapi.VerifyResult{Match: v.Get("match").Bool(), NeedsRehash: v.Get("needsRehash").Bool()}, nil
}

func (h *jsHost) Create(_ context.Context, model string, data hostapi.Row) (hostapi.Row, error) {
	v, err := h.call("create", model, toJSON(data))
	if err != nil {
		return nil, err
	}
	return rowFrom(v)
}

func (h *jsHost) FindOne(_ context.Context, model string, where hostapi.Where) (hostapi.Row, error) {
	v, err := h.call("findOne", model, toJSON(where))
	if err != nil {
		return nil, err
	}
	return rowFrom(v)
}

func (h *jsHost) Update(_ context.Context, model string, where hostapi.Where, data hostapi.Row) (hostapi.Row, error) {
	v, err := h.call("update", model, toJSON(where), toJSON(data))
	if err != nil {
		return nil, err
	}
	r, err := rowFrom(v)
	if err == nil && r == nil {
		return nil, hostapi.ErrNotFound
	}
	return r, err
}

func (h *jsHost) Delete(_ context.Context, model string, where hostapi.Where) error {
	_, err := h.call("delete", model, toJSON(where))
	return err
}

func (h *jsHost) Consume(_ context.Context, model string, where hostapi.Where) (hostapi.Row, error) {
	v, err := h.call("consume", model, toJSON(where))
	if err != nil {
		return nil, err
	}
	return rowFrom(v)
}

func (h *jsHost) Increment(_ context.Context, model, id, field string, create hostapi.Row) (hostapi.Row, error) {
	v, err := h.call("increment", model, id, field, toJSON(create))
	if err != nil {
		return nil, err
	}
	return rowFrom(v)
}

func (h *jsHost) DeleteExpired(_ context.Context, model string, before time.Time) (int, error) {
	v, err := h.call("deleteExpired", model, float64(before.UnixMilli()))
	if err != nil {
		return 0, err
	}
	return v.Int(), nil
}

func (h *jsHost) DeleteBefore(_ context.Context, model, field string, before time.Time) (int, error) {
	v, err := h.call("deleteBefore", model, field, float64(before.UnixMilli()))
	if err != nil {
		return 0, err
	}
	return v.Int(), nil
}

func (h *jsHost) FindMany(_ context.Context, model string, q hostapi.Query) ([]hostapi.Row, error) {
	v, err := h.call("findMany", model, toJSON(q))
	if err != nil {
		return nil, err
	}
	var rows []hostapi.Row
	if err := json.Unmarshal([]byte(v.String()), &rows); err != nil {
		return nil, err
	}
	return rows, nil
}

func (h *jsHost) Count(_ context.Context, model string, where hostapi.Where) (int, error) {
	v, err := h.call("count", model, toJSON(where))
	if err != nil {
		return 0, err
	}
	return v.Int(), nil
}

func (h *jsHost) Now() time.Time {
	return time.UnixMilli(int64(h.obj.Call("now").Float()))
}

func (h *jsHost) RandomBytes(n int) ([]byte, error) {
	v := h.obj.Call("randomBytes", n) // Uint8Array, synchronous
	b := make([]byte, n)
	if js.CopyBytesToGo(b, v) != n {
		return nil, errors.New("host returned too few random bytes")
	}
	return b, nil
}

func (h *jsHost) Log(level, msg string, fields map[string]any) {
	h.obj.Call("log", level, msg, toJSON(fields))
}
