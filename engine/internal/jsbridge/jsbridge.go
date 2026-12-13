//go:build js && wasm

// Package jsbridge connects Go running as WebAssembly to the JavaScript host:
// promises in both directions and hostapi.Host over the host object.
package jsbridge

import (
	"context"
	"encoding/json"
	"errors"
	"syscall/js"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// NewPromise runs fn in a goroutine and settles a JS Promise with its result.
func NewPromise(fn func() (any, error)) js.Value {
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

// Await blocks the current goroutine until a JS Promise settles.
func Await(p js.Value) (js.Value, error) {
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

// Host adapts the JS host object to hostapi.Host. Rows cross the boundary
// as JSON strings, which keeps the bridge small and the types exact.
type Host struct{ obj js.Value }

// NewHost wraps the JS host object.
func NewHost(obj js.Value) *Host { return &Host{obj: obj} }

func (h *Host) call(method string, args ...any) (js.Value, error) {
	return Await(h.obj.Call(method, args...))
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

func (h *Host) Store() hostapi.Store     { return h }
func (h *Host) HTTP() hostapi.HTTPClient { return h }

func (h *Host) Do(_ context.Context, req hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	v, err := h.call("httpRequest", toJSON(req))
	if err != nil {
		return hostapi.HTTPResponse{}, err
	}
	var resp hostapi.HTTPResponse
	err = json.Unmarshal([]byte(v.String()), &resp)
	return resp, err
}
func (h *Host) Mail() hostapi.Mailer { return h }

func (h *Host) Send(_ context.Context, msg hostapi.Message) error {
	_, err := h.call("sendMail", toJSON(msg))
	return err
}
func (h *Host) Passwords() hostapi.Passwords { return h }

func (h *Host) Hash(_ context.Context, password string) (string, error) {
	v, err := h.call("passwordHash", password)
	if err != nil {
		return "", err
	}
	return v.String(), nil
}

func (h *Host) Verify(_ context.Context, hash, password string) (hostapi.VerifyResult, error) {
	v, err := h.call("passwordVerify", hash, password)
	if err != nil {
		return hostapi.VerifyResult{}, err
	}
	return hostapi.VerifyResult{Match: v.Get("match").Bool(), NeedsRehash: v.Get("needsRehash").Bool()}, nil
}

// Signatures checks signatures with the host's native crypto. It is its own
// type because Host.Verify already checks passwords.
func (h *Host) Signatures() hostapi.Signatures { return signatures{h} }

type signatures struct{ h *Host }

func (s signatures) Verify(_ context.Context, alg string, publicKey, data, sig []byte) (bool, error) {
	v, err := s.h.call("verifySignature", alg, bytesToJS(publicKey), bytesToJS(data), bytesToJS(sig))
	if err != nil {
		return false, err
	}
	return v.Bool(), nil
}

func (s signatures) SignES256(_ context.Context, label string, data []byte) ([]byte, error) {
	v, err := s.h.call("signES256", label, bytesToJS(data))
	if err != nil {
		return nil, err
	}
	return jsToBytes(v), nil
}

func (s signatures) PublicKeyES256(_ context.Context, label string) ([]byte, error) {
	v, err := s.h.call("publicKeyES256", label)
	if err != nil {
		return nil, err
	}
	return jsToBytes(v), nil
}

// Policies runs the developer's policy function through the host's
// "policy" call, when the host has one.
func (h *Host) Policies() hostapi.Policies {
	if f := h.obj.Get("policy"); f.Type() != js.TypeFunction {
		return nil
	}
	return policies{h}
}

type policies struct{ h *Host }

func (p policies) Decide(_ context.Context, q hostapi.PolicyQuery) (hostapi.PolicyVerdict, error) {
	v, err := p.h.call("policy", toJSON(q))
	if err != nil {
		return hostapi.PolicyVerdict{}, err
	}
	var out hostapi.PolicyVerdict
	if v.Type() == js.TypeString {
		err = json.Unmarshal([]byte(v.String()), &out)
	}
	return out, err
}

func jsToBytes(v js.Value) []byte {
	b := make([]byte, v.Get("length").Int())
	js.CopyBytesToGo(b, v)
	return b
}

func bytesToJS(b []byte) js.Value {
	a := js.Global().Get("Uint8Array").New(len(b))
	js.CopyBytesToJS(a, b)
	return a
}

func (h *Host) Create(_ context.Context, model string, data hostapi.Row) (hostapi.Row, error) {
	v, err := h.call("create", model, toJSON(data))
	if err != nil {
		return nil, err
	}
	return rowFrom(v)
}

func (h *Host) FindOne(_ context.Context, model string, where hostapi.Where) (hostapi.Row, error) {
	v, err := h.call("findOne", model, toJSON(where))
	if err != nil {
		return nil, err
	}
	return rowFrom(v)
}

func (h *Host) Update(_ context.Context, model string, where hostapi.Where, data hostapi.Row) (hostapi.Row, error) {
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

func (h *Host) Delete(_ context.Context, model string, where hostapi.Where) error {
	_, err := h.call("delete", model, toJSON(where))
	return err
}

func (h *Host) Consume(_ context.Context, model string, where hostapi.Where) (hostapi.Row, error) {
	v, err := h.call("consume", model, toJSON(where))
	if err != nil {
		return nil, err
	}
	return rowFrom(v)
}

func (h *Host) Increment(_ context.Context, model, id, field string, create hostapi.Row) (hostapi.Row, error) {
	v, err := h.call("increment", model, id, field, toJSON(create))
	if err != nil {
		return nil, err
	}
	return rowFrom(v)
}

func (h *Host) DeleteExpired(_ context.Context, model string, before time.Time) (int, error) {
	v, err := h.call("deleteExpired", model, float64(before.UnixMilli()))
	if err != nil {
		return 0, err
	}
	return v.Int(), nil
}

func (h *Host) DeleteBefore(_ context.Context, model, field string, before time.Time) (int, error) {
	v, err := h.call("deleteBefore", model, field, float64(before.UnixMilli()))
	if err != nil {
		return 0, err
	}
	return v.Int(), nil
}

func (h *Host) FindMany(_ context.Context, model string, q hostapi.Query) ([]hostapi.Row, error) {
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

func (h *Host) Count(_ context.Context, model string, where hostapi.Where) (int, error) {
	v, err := h.call("count", model, toJSON(where))
	if err != nil {
		return 0, err
	}
	return v.Int(), nil
}

func (h *Host) Now() time.Time {
	return time.UnixMilli(int64(h.obj.Call("now").Float()))
}

func (h *Host) RandomBytes(n int) ([]byte, error) {
	v := h.obj.Call("randomBytes", n) // Uint8Array, synchronous
	b := make([]byte, n)
	if js.CopyBytesToGo(b, v) != n {
		return nil, errors.New("host returned too few random bytes")
	}
	return b, nil
}

func (h *Host) Log(level, msg string, fields map[string]any) {
	h.obj.Call("log", level, msg, toJSON(fields))
}
