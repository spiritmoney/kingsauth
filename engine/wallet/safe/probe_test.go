package safe_test

import (
	"math/big"
	"testing"

	"github.com/kingsauth/kingsauth/engine/wallet/internal/anviltest"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// Temporary probe: which of chain id and gas limits matters.
func TestProbe(t *testing.T) {
	for _, tc := range []struct {
		name     string
		chain    uint64
		session  bool
		verifyGas int64
	}{
		{"deploy only, 84532", 84532, false, 600_000},
		{"deploy only, 11155111", 11155111, false, 600_000},
		{"session, 84532", 84532, true, 600_000},
		{"session, 11155111, verify 2M", 11155111, true, 2_000_000},
		{"session, 11155111", 11155111, true, 600_000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := anviltest.StartAs(t, tc.chain)
			module := safe.AllowanceModules[11155111]
			key, owner := newOwner(t)
			account := safe.Address(owner)
			c.SetBalance(account, new(big.Int).Mul(big.NewInt(1e18), big.NewInt(1)))
			_, delegate := newOwner(t)
			calls := []safe.Call{{To: delegate, Value: big.NewInt(1)}}
			if tc.session {
				calls = safe.SessionCalls(account, module, true, safe.Allowance{Delegate: delegate, Amount: big.NewInt(5e16)}, big.NewInt(1e16))
			}
			op := newOp(owner, 0, calls, true)
			op.CallGasLimit = big.NewInt(600_000)
			op.VerificationGasLimit = big.NewInt(tc.verifyGas)
			sign(key, op, c.ID)
			_, ok := c.SendOps(op)
			t.Logf("RESULT %s ok=%v", tc.name, ok)
		})
	}
}
