package evm

import (
	"encoding/hex"
	"errors"
	"math/big"
	"strings"
)

// Tx is an EIP-1559 (type 2) transaction, the format every supported EVM
// chain accepts.
type Tx struct {
	ChainID              *big.Int
	Nonce                uint64
	MaxPriorityFeePerGas *big.Int
	MaxFeePerGas         *big.Int
	Gas                  uint64
	To                   *[20]byte // nil deploys a contract
	Value                *big.Int
	Data                 []byte
}

// Signature is a recoverable ECDSA signature in EVM form.
type Signature struct {
	R, S    *big.Int
	YParity byte
}

func (t *Tx) fields() rlpList {
	var to []byte
	if t.To != nil {
		to = t.To[:]
	}
	return rlpList{t.ChainID, t.Nonce, t.MaxPriorityFeePerGas, t.MaxFeePerGas, t.Gas, to, t.Value, t.Data, rlpList{}}
}

// SigningHash is the 32-byte digest the key shares sign together.
func (t *Tx) SigningHash() [32]byte {
	return Keccak256([]byte{0x02}, rlpEncode(t.fields()))
}

// Encode returns the signed raw transaction for eth_sendRawTransaction.
func (t *Tx) Encode(sig Signature) []byte {
	f := append(t.fields(), uint64(sig.YParity), sig.R, sig.S)
	return append([]byte{0x02}, rlpEncode(f)...)
}

// Hash is the transaction hash a block explorer shows.
func (t *Tx) Hash(sig Signature) [32]byte { return Keccak256(t.Encode(sig)) }

// Sender recovers who signed the transaction, so the engine can check a
// signature before it is ever broadcast.
func (t *Tx) Sender(sig Signature) ([20]byte, error) {
	return Recover(t.SigningHash(), sig.R, sig.S, sig.YParity)
}

func (t *Tx) Validate() error {
	switch {
	case t.ChainID == nil || t.ChainID.Sign() <= 0:
		return errors.New("evm: chain id is required")
	case t.MaxFeePerGas == nil || t.MaxPriorityFeePerGas == nil:
		return errors.New("evm: fees are required")
	case t.MaxPriorityFeePerGas.Cmp(t.MaxFeePerGas) > 0:
		return errors.New("evm: priority fee is above the max fee")
	case t.Gas < 21000:
		return errors.New("evm: gas must be at least 21000")
	case t.Value == nil || t.Value.Sign() < 0:
		return errors.New("evm: value must be zero or more")
	}
	return nil
}

// ChecksumAddress formats an address with EIP-55 mixed-case checksum.
func ChecksumAddress(a [20]byte) string {
	lower := hex.EncodeToString(a[:])
	h := Keccak256([]byte(lower))
	var b strings.Builder
	b.WriteString("0x")
	for i, c := range lower {
		nibble := h[i/2] >> (4 * (1 - uint(i%2))) & 0x0f
		if c >= 'a' && nibble >= 8 {
			b.WriteRune(c - 32)
		} else {
			b.WriteRune(c)
		}
	}
	return b.String()
}

// ParseAddress reads a 0x-prefixed address. Mixed-case input must carry a
// valid EIP-55 checksum, which catches most typing mistakes.
func ParseAddress(s string) ([20]byte, error) {
	var a [20]byte
	if !strings.HasPrefix(s, "0x") || len(s) != 42 {
		return a, errors.New("evm: address must be 0x followed by 40 hex characters")
	}
	b, err := hex.DecodeString(s[2:])
	if err != nil {
		return a, errors.New("evm: address is not hex")
	}
	copy(a[:], b)
	body := s[2:]
	if body != strings.ToLower(body) && body != strings.ToUpper(body) && ChecksumAddress(a) != s {
		return a, errors.New("evm: address checksum does not match")
	}
	return a, nil
}
