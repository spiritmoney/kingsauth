package mpc

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"io"
	"sync"
)

// A seeded run draws all of a party's randomness from AES-256-CTR keyed
// by a 32-byte secret seed, instead of from crypto/rand. Given the same
// seed and the same incoming messages in the same order, the party sends
// the same messages again. The wallet service uses this to rebuild a run
// in another process from the seed and the messages it has received so
// far (see wallet/service/runs.go): nothing but bytes is stored.
//
// The seed is as secret as the share the run makes or uses. A seed must
// never be replayed with different incoming messages: the service allows
// one answer per step, settled by a version check in the store.

type seedKey struct{}

// WithSeed makes runs started with ctx draw their randomness from seed.
func WithSeed(ctx context.Context, seed []byte) context.Context {
	return context.WithValue(ctx, seedKey{}, append([]byte(nil), seed...))
}

func seedFrom(ctx context.Context) []byte {
	s, _ := ctx.Value(seedKey{}).([]byte)
	return s
}

// drbg is a keystream reader, safe for concurrent use.
type drbg struct {
	mu sync.Mutex
	s  cipher.Stream
}

func newDRBG(seed []byte, label string) io.Reader {
	m := hmac.New(sha256.New, seed)
	m.Write([]byte("kingsauth mpc run v1\x00" + label))
	block, _ := aes.NewCipher(m.Sum(nil))
	return &drbg{s: cipher.NewCTR(block, make([]byte, aes.BlockSize))}
}

func (d *drbg) Read(p []byte) (int, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	clear(p)
	d.s.XORKeyStream(p, p)
	return len(p), nil
}

// seedParams points a party's random sources at the seed, if there is one.
// Each party and purpose gets its own stream.
type randSetter interface {
	SetRand(io.Reader)
	SetPartialKeyRand(io.Reader)
}

func seedParams(ctx context.Context, params randSetter, party string) {
	seed := seedFrom(ctx)
	if seed == nil {
		return
	}
	params.SetRand(newDRBG(seed, party+"\x00rand"))
	params.SetPartialKeyRand(newDRBG(seed, party+"\x00partial"))
}
