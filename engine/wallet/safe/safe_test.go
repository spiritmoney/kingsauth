package safe_test

import (
	"bytes"
	"encoding/hex"
	"math/big"
	"testing"

	"github.com/KarpelesLab/secp256k1"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/internal/anviltest"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

func newOwner(t *testing.T) (*secp256k1.PrivateKey, [20]byte) {
	k, err := secp256k1.GeneratePrivateKey()
	if err != nil {
		t.Fatal(err)
	}
	x, y, err := evm.ParsePublicKey(k.PubKey().SerializeUncompressed())
	if err != nil {
		t.Fatal(err)
	}
	return k, evm.Address(x, y)
}

func sign(k *secp256k1.PrivateKey, op *safe.UserOp, chainID uint64) {
	h := op.SafeOpHash(chainID)
	r, s, v := secp256k1.Sign(k, h[:]).Export()
	op.SetSignature(evm.Signature{R: r, S: s, YParity: v})
}

func gwei(n int64) *big.Int { return new(big.Int).Mul(big.NewInt(n), big.NewInt(1_000_000_000)) }

func newOp(owner [20]byte, nonce int64, calls []safe.Call, deploy bool) *safe.UserOp {
	data, _ := safe.CallData(calls)
	op := &safe.UserOp{
		Sender: safe.Address(owner), Nonce: big.NewInt(nonce), CallData: data,
		CallGasLimit: big.NewInt(300_000), VerificationGasLimit: big.NewInt(600_000), PreVerificationGas: big.NewInt(60_000),
		MaxFeePerGas: gwei(3), MaxPriorityFeePerGas: gwei(1), ValidUntil: 1 << 40,
	}
	if deploy {
		f := safe.ProxyFactory
		op.Factory, op.FactoryData = &f, safe.FactoryData(owner)
	}
	return op
}

// The contracts on the chain are the published ones, byte for byte.
func TestPublishedCode(t *testing.T) {
	c := anviltest.Start(t)
	for a, want := range safe.CodeHashes {
		h := evm.Keccak256(c.Code(a))
		if hex.EncodeToString(h[:]) != want {
			t.Fatalf("%s: code hash %x, Safe publishes %s", evm.ChecksumAddress(a), h, want)
		}
	}
	for _, a := range [][20]byte{safe.Module, safe.ModuleSetup, safe.EntryPoint} {
		if len(c.Code(a)) == 0 {
			t.Fatalf("no code at %s", evm.ChecksumAddress(a))
		}
	}
}

func TestDeployOnFirstSendThenSendAgain(t *testing.T) {
	c := anviltest.Start(t)
	key, owner := newOwner(t)
	account := safe.Address(owner)
	if len(c.Code(account)) != 0 {
		t.Fatal("the account exists before its first operation")
	}
	c.SetBalance(account, new(big.Int).Mul(big.NewInt(1e18), big.NewInt(1)))
	to, _ := evm.ParseAddress("0x00000000000000000000000000000000000bEEF1")
	amount := big.NewInt(1e15)

	op := newOp(owner, 0, []safe.Call{{To: to, Value: amount}}, true)
	sign(key, op, c.ID)

	// Our hashes match the ones the contracts compute.
	got, err := c.EthCall(safe.EntryPoint, safe.UserOpHashCall(op))
	if err != nil {
		t.Fatal(err)
	}
	if h := op.Hash(c.ID); !bytes.Equal(got, h[:]) {
		t.Fatalf("user operation hash: EntryPoint %x, ours %x", got, h)
	}
	// The module's getOperationHash takes the operation as deployed
	// accounts send it; the hash does not depend on the account existing.
	got, err = c.EthCall(safe.Module, safe.OperationHashCall(op))
	if err != nil {
		t.Fatal(err)
	}
	if h := op.SafeOpHash(c.ID); !bytes.Equal(got, h[:]) {
		t.Fatalf("Safe operation hash: module %x, ours %x", got, h)
	}
	if signer, err := op.Signer(c.ID); err != nil || signer != owner {
		t.Fatalf("signer %x, %v", signer, err)
	}

	if _, ok := c.SendOps(op); !ok {
		t.Fatal("the first operation failed")
	}
	if len(c.Code(account)) == 0 {
		t.Fatal("the account was not deployed")
	}
	if c.Balance(to).Cmp(amount) != 0 {
		t.Fatalf("recipient has %s", c.Balance(to))
	}

	// Second send: no factory, a batch of two through MultiSendCallOnly.
	to2, _ := evm.ParseAddress("0x00000000000000000000000000000000000bEEF2")
	op2 := newOp(owner, 1, []safe.Call{{To: to, Value: amount}, {To: to2, Value: amount}}, false)
	sign(key, op2, c.ID)
	if _, ok := c.SendOps(op2); !ok {
		t.Fatal("the batch failed")
	}
	if c.Balance(to).Cmp(new(big.Int).Mul(amount, big.NewInt(2))) != 0 || c.Balance(to2).Cmp(amount) != 0 {
		t.Fatalf("balances %s %s", c.Balance(to), c.Balance(to2))
	}

	// A signature from anyone else is refused, and so is a changed field.
	other, _ := newOwner(t)
	op3 := newOp(owner, 2, []safe.Call{{To: to, Value: amount}}, false)
	sign(other, op3, c.ID)
	if _, ok := c.SendOps(op3); ok {
		t.Fatal("a stranger's signature was accepted")
	}
	op4 := newOp(owner, 2, []safe.Call{{To: to, Value: amount}}, false)
	sign(key, op4, c.ID)
	op4.MaxFeePerGas = gwei(4)
	if _, ok := c.SendOps(op4); ok {
		t.Fatal("a changed fee was accepted")
	}
}

func TestJSONRoundTrip(t *testing.T) {
	_, owner := newOwner(t)
	op := newOp(owner, 7, []safe.Call{{To: owner, Value: big.NewInt(1), Data: []byte{1, 2}}}, true)
	pm := safe.MultiSendCallOnly
	op.Paymaster, op.PaymasterData = &pm, []byte{9}
	op.PaymasterVerificationGasLimit, op.PaymasterPostOpGasLimit = big.NewInt(5), big.NewInt(6)
	op.ValidAfter = 100
	back, err := safe.FromJSON(op.ToJSON())
	if err != nil {
		t.Fatal(err)
	}
	if back.SafeOpHash(1) != op.SafeOpHash(1) || back.Hash(1) != op.Hash(1) || len(back.Signature) != 0 {
		t.Fatal("the operation changed on the way through JSON")
	}
}

func TestSessionKeyThroughAllowanceModule(t *testing.T) {
	c := anviltest.StartAs(t, 11155111)
	module := safe.AllowanceModules[11155111]
	key, owner := newOwner(t)
	account := safe.Address(owner)
	c.SetBalance(account, new(big.Int).Mul(big.NewInt(1e18), big.NewInt(1)))
	_, delegate := newOwner(t)
	limit := big.NewInt(5e16) // 0.05
	float := big.NewInt(1e16)

	// One operation deploys the account and sets the session key up.
	calls := safe.SessionCalls(account, module, true, safe.Allowance{Delegate: delegate, Amount: limit}, float)
	op := newOp(owner, 0, calls, true)
	op.CallGasLimit = big.NewInt(600_000)
	sign(key, op, c.ID)
	if _, ok := c.SendOps(op); !ok {
		t.Fatal("the session setup failed")
	}
	if got, _ := c.EthCall(account, safe.IsModuleEnabledCall(module)); len(got) != 32 || got[31] != 1 {
		t.Fatal("the module is not on")
	}
	if c.Balance(delegate).Cmp(float) != 0 {
		t.Fatalf("delegate float %s", c.Balance(delegate))
	}

	to, _ := evm.ParseAddress("0x00000000000000000000000000000000000bEEF3")
	var native [20]byte
	if !c.SendAs(delegate, module, safe.AllowanceTransfer(account, native, to, delegate, big.NewInt(2e16))) {
		t.Fatal("a send within the allowance failed")
	}
	if c.Balance(to).Cmp(big.NewInt(2e16)) != 0 {
		t.Fatalf("recipient has %s", c.Balance(to))
	}
	if c.SendAs(delegate, module, safe.AllowanceTransfer(account, native, to, delegate, big.NewInt(4e16))) {
		t.Fatal("a send over the allowance went through")
	}
	// Anyone else is refused, even naming the delegate.
	_, stranger := newOwner(t)
	c.SetBalance(stranger, big.NewInt(1e17))
	if c.SendAs(stranger, module, safe.AllowanceTransfer(account, native, to, delegate, big.NewInt(1e15))) {
		t.Fatal("a stranger sent with the delegate's allowance")
	}
	out, _ := c.EthCall(module, safe.TokenAllowanceCall(account, delegate, native))
	if spent := new(big.Int).SetBytes(out[32:64]); spent.Cmp(big.NewInt(2e16)) != 0 {
		t.Fatalf("spent %s", spent)
	}
}
