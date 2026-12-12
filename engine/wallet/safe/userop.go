package safe

import (
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// UserOp is an EntryPoint v0.7 user operation, in the unpacked form
// bundlers take over JSON-RPC. ValidAfter and ValidUntil are the Safe
// module's time window; they travel at the front of the signature.
type UserOp struct {
	Sender                        [20]byte
	Nonce                         *big.Int
	Factory                       *[20]byte // set on the first operation only
	FactoryData                   []byte
	CallData                      []byte
	CallGasLimit                  *big.Int
	VerificationGasLimit          *big.Int
	PreVerificationGas            *big.Int
	MaxFeePerGas                  *big.Int
	MaxPriorityFeePerGas          *big.Int
	Paymaster                     *[20]byte
	PaymasterVerificationGasLimit *big.Int
	PaymasterPostOpGasLimit       *big.Int
	PaymasterData                 []byte
	ValidAfter                    uint64
	ValidUntil                    uint64
	Signature                     []byte // r, s, v from the owner; empty before signing
}

func (u *UserOp) InitCode() []byte {
	if u.Factory == nil {
		return nil
	}
	return append(append([]byte{}, u.Factory[:]...), u.FactoryData...)
}

func (u *UserOp) PaymasterAndData() []byte {
	if u.Paymaster == nil {
		return nil
	}
	b := append([]byte{}, u.Paymaster[:]...)
	b = append(b, u128(u.PaymasterVerificationGasLimit)...)
	b = append(b, u128(u.PaymasterPostOpGasLimit)...)
	return append(b, u.PaymasterData...)
}

func u128(n *big.Int) []byte {
	b := make([]byte, 16)
	if n != nil {
		n.FillBytes(b)
	}
	return b
}

func u48(n uint64) []byte {
	b := make([]byte, 6)
	for i := 5; i >= 0; i-- {
		b[i] = byte(n)
		n >>= 8
	}
	return b
}

func orZero(n *big.Int) *big.Int {
	if n == nil {
		return new(big.Int)
	}
	return n
}

// Check makes sure every number fits its field before anything is hashed.
func (u *UserOp) Check() error {
	limit128 := new(big.Int).Lsh(big.NewInt(1), 128)
	for name, n := range map[string]*big.Int{
		"callGasLimit": u.CallGasLimit, "verificationGasLimit": u.VerificationGasLimit,
		"maxFeePerGas": u.MaxFeePerGas, "maxPriorityFeePerGas": u.MaxPriorityFeePerGas,
		"paymasterVerificationGasLimit": u.PaymasterVerificationGasLimit, "paymasterPostOpGasLimit": u.PaymasterPostOpGasLimit,
	} {
		if n != nil && (n.Sign() < 0 || n.Cmp(limit128) >= 0) {
			return fmt.Errorf("safe: %s is out of range", name)
		}
	}
	for name, n := range map[string]*big.Int{"nonce": u.Nonce, "preVerificationGas": u.PreVerificationGas} {
		if n == nil || n.Sign() < 0 || n.BitLen() > 256 {
			return fmt.Errorf("safe: %s is out of range", name)
		}
	}
	if u.ValidAfter >= 1<<48 || u.ValidUntil >= 1<<48 {
		return errors.New("safe: the time window is out of range")
	}
	if u.Factory == nil && len(u.FactoryData) > 0 || u.Paymaster == nil && len(u.PaymasterData) > 0 {
		return errors.New("safe: data without its address")
	}
	return nil
}

// SafeOpHash is what the owner signs: the module's EIP-712 hash of every
// field of the operation, the time window and the EntryPoint.
func (u *UserOp) SafeOpHash(chainID uint64) [32]byte {
	ic := evm.Keccak256(u.InitCode())
	cd := evm.Keccak256(u.CallData)
	pd := evm.Keccak256(u.PaymasterAndData())
	s := evm.Keccak256(
		safeOpTypeHash[:], word(u.Sender[:]), uword(u.Nonce), ic[:], cd[:],
		uword(orZero(u.VerificationGasLimit)), uword(orZero(u.CallGasLimit)), uword(u.PreVerificationGas),
		uword(orZero(u.MaxPriorityFeePerGas)), uword(orZero(u.MaxFeePerGas)), pd[:],
		word(u48(u.ValidAfter)), word(u48(u.ValidUntil)), word(EntryPoint[:]),
	)
	domain := evm.Keccak256(domainTypeHash[:], uword(new(big.Int).SetUint64(chainID)), word(Module[:]))
	return evm.Keccak256([]byte{0x19, 0x01}, domain[:], s[:])
}

// Hash is the EntryPoint's user operation hash, the one bundlers report.
func (u *UserOp) Hash(chainID uint64) [32]byte {
	ic := evm.Keccak256(u.InitCode())
	cd := evm.Keccak256(u.CallData)
	pd := evm.Keccak256(u.PaymasterAndData())
	gasLimits := append(u128(u.VerificationGasLimit), u128(u.CallGasLimit)...)
	fees := append(u128(u.MaxPriorityFeePerGas), u128(u.MaxFeePerGas)...)
	packed := evm.Keccak256(word(u.Sender[:]), uword(u.Nonce), ic[:], cd[:], gasLimits, uword(u.PreVerificationGas), fees, pd[:])
	return evm.Keccak256(packed[:], word(EntryPoint[:]), uword(new(big.Int).SetUint64(chainID)))
}

// SignatureField is the operation's signature as the module reads it: the
// time window, then the owner's signature (r, s, v with v 27 or 28).
func (u *UserOp) SignatureField() []byte {
	b := append(u48(u.ValidAfter), u48(u.ValidUntil)...)
	return append(b, u.Signature...)
}

// SetSignature puts the owner's signature on the operation.
func (u *UserOp) SetSignature(sig evm.Signature) {
	b := make([]byte, 65)
	sig.R.FillBytes(b[:32])
	sig.S.FillBytes(b[32:64])
	b[64] = 27 + sig.YParity
	u.Signature = b
}

// DummySignature stands in for the owner's signature while bundlers
// estimate gas. It has the right length and does not recover to the owner.
func DummySignature() []byte {
	b := make([]byte, 65)
	for i := range 64 {
		b[i] = 0x11
	}
	b[64] = 27
	return b
}

// Signer recovers the owner from a signed operation.
func (u *UserOp) Signer(chainID uint64) ([20]byte, error) {
	if len(u.Signature) != 65 || u.Signature[64] < 27 {
		return [20]byte{}, errors.New("safe: no signature")
	}
	h := u.SafeOpHash(chainID)
	return evm.Recover(h, new(big.Int).SetBytes(u.Signature[:32]), new(big.Int).SetBytes(u.Signature[32:64]), u.Signature[64]-27)
}

// JSON is the operation as bundlers take it (ERC-4337 v0.7 JSON-RPC) and
// as the client sees it before signing, with the time window alongside.
type JSON struct {
	Sender                        string `json:"sender"`
	Nonce                         string `json:"nonce"`
	Factory                       string `json:"factory,omitempty"`
	FactoryData                   string `json:"factoryData,omitempty"`
	CallData                      string `json:"callData"`
	CallGasLimit                  string `json:"callGasLimit"`
	VerificationGasLimit          string `json:"verificationGasLimit"`
	PreVerificationGas            string `json:"preVerificationGas"`
	MaxFeePerGas                  string `json:"maxFeePerGas"`
	MaxPriorityFeePerGas          string `json:"maxPriorityFeePerGas"`
	Paymaster                     string `json:"paymaster,omitempty"`
	PaymasterVerificationGasLimit string `json:"paymasterVerificationGasLimit,omitempty"`
	PaymasterPostOpGasLimit       string `json:"paymasterPostOpGasLimit,omitempty"`
	PaymasterData                 string `json:"paymasterData,omitempty"`
	Signature                     string `json:"signature"`
}

func q(n *big.Int) string { return "0x" + orZero(n).Text(16) }

func hx(b []byte) string { return "0x" + hex.EncodeToString(b) }

// ToJSON writes the operation for a bundler. The signature field carries
// the time window, and the dummy signature until the owner signs.
func (u *UserOp) ToJSON() JSON {
	j := JSON{
		Sender: evm.ChecksumAddress(u.Sender), Nonce: q(u.Nonce), CallData: hx(u.CallData),
		CallGasLimit: q(u.CallGasLimit), VerificationGasLimit: q(u.VerificationGasLimit), PreVerificationGas: q(u.PreVerificationGas),
		MaxFeePerGas: q(u.MaxFeePerGas), MaxPriorityFeePerGas: q(u.MaxPriorityFeePerGas),
	}
	if u.Factory != nil {
		j.Factory, j.FactoryData = evm.ChecksumAddress(*u.Factory), hx(u.FactoryData)
	}
	if u.Paymaster != nil {
		j.Paymaster, j.PaymasterData = evm.ChecksumAddress(*u.Paymaster), hx(u.PaymasterData)
		j.PaymasterVerificationGasLimit, j.PaymasterPostOpGasLimit = q(u.PaymasterVerificationGasLimit), q(u.PaymasterPostOpGasLimit)
	}
	sig := u.Signature
	if len(sig) == 0 {
		sig = DummySignature()
	}
	j.Signature = hx(append(append(u48(u.ValidAfter), u48(u.ValidUntil)...), sig...))
	return j
}

func parseQ(s string, optional bool) (*big.Int, error) {
	if s == "" && optional {
		return nil, nil
	}
	d, ok := strings.CutPrefix(s, "0x")
	if !ok || d == "" || len(d) > 64 {
		return nil, fmt.Errorf("safe: bad quantity %q", s)
	}
	n, ok := new(big.Int).SetString(d, 16)
	if !ok {
		return nil, fmt.Errorf("safe: bad quantity %q", s)
	}
	return n, nil
}

func parseHex(s string) ([]byte, error) {
	if s == "" || s == "0x" {
		return nil, nil
	}
	d, ok := strings.CutPrefix(s, "0x")
	if !ok {
		return nil, fmt.Errorf("safe: bad hex %q", s)
	}
	return hex.DecodeString(d)
}

// FromJSON reads an operation back. A signature of the dummy is dropped.
func FromJSON(j JSON) (*UserOp, error) {
	u := &UserOp{}
	var err error
	if u.Sender, err = evm.ParseAddress(j.Sender); err != nil {
		return nil, err
	}
	nums := []struct {
		dst *(*big.Int)
		s   string
		opt bool
	}{
		{&u.Nonce, j.Nonce, false}, {&u.CallGasLimit, j.CallGasLimit, false}, {&u.VerificationGasLimit, j.VerificationGasLimit, false},
		{&u.PreVerificationGas, j.PreVerificationGas, false}, {&u.MaxFeePerGas, j.MaxFeePerGas, false}, {&u.MaxPriorityFeePerGas, j.MaxPriorityFeePerGas, false},
		{&u.PaymasterVerificationGasLimit, j.PaymasterVerificationGasLimit, true}, {&u.PaymasterPostOpGasLimit, j.PaymasterPostOpGasLimit, true},
	}
	for _, n := range nums {
		if *n.dst, err = parseQ(n.s, n.opt); err != nil {
			return nil, err
		}
	}
	if j.Factory != "" {
		f, err := evm.ParseAddress(j.Factory)
		if err != nil {
			return nil, err
		}
		u.Factory = &f
	}
	if u.FactoryData, err = parseHex(j.FactoryData); err != nil {
		return nil, err
	}
	if u.CallData, err = parseHex(j.CallData); err != nil {
		return nil, err
	}
	if j.Paymaster != "" {
		p, err := evm.ParseAddress(j.Paymaster)
		if err != nil {
			return nil, err
		}
		u.Paymaster = &p
	}
	if u.PaymasterData, err = parseHex(j.PaymasterData); err != nil {
		return nil, err
	}
	sig, err := parseHex(j.Signature)
	if err != nil || len(sig) < 12 {
		return nil, errors.New("safe: the signature field has no time window")
	}
	for i := range 6 {
		u.ValidAfter = u.ValidAfter<<8 | uint64(sig[i])
		u.ValidUntil = u.ValidUntil<<8 | uint64(sig[6+i])
	}
	if s := sig[12:]; len(s) > 0 && hex.EncodeToString(s) != hex.EncodeToString(DummySignature()) {
		u.Signature = s
	}
	return u, u.Check()
}

func dynBytes(b []byte) []byte {
	return append(uword(big.NewInt(int64(len(b)))), pad(b)...)
}

// Packed is the operation as the EntryPoint's PackedUserOperation tuple,
// ABI-encoded on its own (without the leading offset).
func (u *UserOp) Packed() []byte {
	tails := [][]byte{dynBytes(u.InitCode()), dynBytes(u.CallData), dynBytes(u.PaymasterAndData()), dynBytes(u.SignatureField())}
	off := 9 * 32
	offs := make([]*big.Int, 4)
	for i, t := range tails {
		offs[i] = big.NewInt(int64(off))
		off += len(t)
	}
	head := [][]byte{
		word(u.Sender[:]), uword(u.Nonce), uword(offs[0]), uword(offs[1]),
		append(u128(u.VerificationGasLimit), u128(u.CallGasLimit)...), uword(u.PreVerificationGas),
		append(u128(u.MaxPriorityFeePerGas), u128(u.MaxFeePerGas)...), uword(offs[2]), uword(offs[3]),
	}
	var out []byte
	for _, h := range append(head, tails...) {
		out = append(out, h...)
	}
	return out
}

const packedOp = "(address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes)"

// selector of a signature the ABI encoder does not take (tuples).
func selector(sig string) []byte {
	h := evm.Keccak256([]byte(sig))
	return h[:4:4]
}

// HandleOpsCall is the EntryPoint call a bundler sends.
func HandleOpsCall(ops []*UserOp, beneficiary [20]byte) []byte {
	out := append(selector("handleOps("+packedOp+"[],address)"), uword(big.NewInt(64))...)
	out = append(out, word(beneficiary[:])...)
	out = append(out, uword(big.NewInt(int64(len(ops))))...)
	var body []byte
	off := 32 * len(ops)
	for _, op := range ops {
		p := op.Packed()
		out = append(out, uword(big.NewInt(int64(off)))...)
		off += len(p)
		body = append(body, p...)
	}
	return append(out, body...)
}

// UserOpHashCall asks the EntryPoint for an operation's hash; OperationHashCall
// asks the module for the hash its owner signs. Both are for checking.
func UserOpHashCall(op *UserOp) []byte {
	return append(append(selector("getUserOpHash("+packedOp+")"), uword(big.NewInt(32))...), op.Packed()...)
}

func OperationHashCall(op *UserOp) []byte {
	return append(append(selector("getOperationHash("+packedOp+")"), uword(big.NewInt(32))...), op.Packed()...)
}
