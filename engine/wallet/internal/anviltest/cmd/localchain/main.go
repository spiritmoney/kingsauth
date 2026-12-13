// localchain starts a throwaway chain for rehearsals outside Go tests: anvil
// with the real Safe and EntryPoint code, and a stand-in ERC-4337 bundler in
// front of it. It prints one line of JSON with the addresses, then runs until
// it is stopped. Used by scripts/live-testnets (--local) to try the whole
// test network run, smart accounts included, without spending anything.
//
//	go run ./wallet/internal/anviltest/cmd/localchain -chain-id 84532
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"testing"

	"github.com/kingsauth/kingsauth/engine/wallet/internal/anviltest"
)

// tb is just enough of testing.TB for anviltest outside a test.
type tb struct {
	testing.TB
	mu       sync.Mutex
	cleanups []func()
}

func (t *tb) Helper()                   {}
func (t *tb) Cleanup(f func())          { t.mu.Lock(); t.cleanups = append(t.cleanups, f); t.mu.Unlock() }
func (t *tb) Fatal(args ...any)         { fmt.Fprintln(os.Stderr, args...); t.close(); os.Exit(1) }
func (t *tb) Fatalf(f string, a ...any) { fmt.Fprintf(os.Stderr, f+"\n", a...); t.close(); os.Exit(1) }
func (t *tb) Skip(args ...any)          { fmt.Fprintln(os.Stderr, args...); t.close(); os.Exit(3) }
func (t *tb) Skipf(f string, a ...any)  { fmt.Fprintf(os.Stderr, f+"\n", a...); t.close(); os.Exit(3) }
func (t *tb) Logf(f string, a ...any)   { fmt.Fprintf(os.Stderr, f+"\n", a...) }
func (t *tb) Errorf(f string, a ...any) { fmt.Fprintf(os.Stderr, f+"\n", a...) }
func (t *tb) close() {
	t.mu.Lock()
	defer t.mu.Unlock()
	for i := len(t.cleanups) - 1; i >= 0; i-- {
		t.cleanups[i]()
	}
	t.cleanups = nil
}

func main() {
	id := flag.Uint64("chain-id", 84532, "the chain id to run as")
	flag.Parse()
	t := &tb{}
	chain := anviltest.StartAs(t, *id)
	bundler := anviltest.NewBundler(chain)
	_ = json.NewEncoder(os.Stdout).Encode(map[string]any{
		"chainId": chain.ID, "rpcUrl": chain.URL, "bundlerUrl": bundler.URL, "funder": anviltest.Funder,
	})
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGTERM, syscall.SIGINT)
	<-stop
	t.close()
}
