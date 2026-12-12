package evm

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strconv"
	"strings"
)

// A small ABI encoder for contract calls: the static types (address, bool,
// uintN, intN, bytesN) and the dynamic bytes and string. Arrays and tuples
// are not supported.

// Function is a parsed function signature such as "transfer(address,uint256)".
type Function struct {
	Name   string
	Inputs []string
}

// ParseFunction reads a canonical signature: a name, then the argument
// types without spaces or names.
func ParseFunction(sig string) (Function, error) {
	open := strings.IndexByte(sig, '(')
	if open <= 0 || !strings.HasSuffix(sig, ")") || len(sig) > 256 {
		return Function{}, fmt.Errorf("evm: %q is not a function signature such as transfer(address,uint256)", sig)
	}
	name := sig[:open]
	for i, c := range name {
		if !(c == '_' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || i > 0 && c >= '0' && c <= '9') {
			return Function{}, fmt.Errorf("evm: %q is not a function name", name)
		}
	}
	f := Function{Name: name}
	if body := sig[open+1 : len(sig)-1]; body != "" {
		for _, t := range strings.Split(body, ",") {
			if _, err := abiType(t); err != nil {
				return Function{}, err
			}
			f.Inputs = append(f.Inputs, t)
		}
	}
	return f, nil
}

func (f Function) Signature() string { return f.Name + "(" + strings.Join(f.Inputs, ",") + ")" }

// Selector is the first four bytes of the signature's Keccak-256 hash.
func (f Function) Selector() [4]byte {
	h := Keccak256([]byte(f.Signature()))
	return [4]byte{h[0], h[1], h[2], h[3]}
}

type typeInfo struct {
	kind    string // address, bool, uint, int, fixedbytes, bytes, string
	bits    int    // uint and int
	size    int    // fixedbytes
	dynamic bool
}

func abiType(t string) (typeInfo, error) {
	bad := fmt.Errorf("evm: the type %q is not supported (use address, bool, uintN, intN, bytesN, bytes or string)", t)
	switch {
	case t == "address":
		return typeInfo{kind: "address"}, nil
	case t == "bool":
		return typeInfo{kind: "bool"}, nil
	case t == "bytes":
		return typeInfo{kind: "bytes", dynamic: true}, nil
	case t == "string":
		return typeInfo{kind: "string", dynamic: true}, nil
	case strings.HasPrefix(t, "uint"), strings.HasPrefix(t, "int"):
		kind, n := "uint", strings.TrimPrefix(t, "uint")
		if !strings.HasPrefix(t, "uint") {
			kind, n = "int", strings.TrimPrefix(t, "int")
		}
		if n == "" {
			return typeInfo{}, fmt.Errorf("evm: write %s256, not %s", kind, kind)
		}
		bits, err := strconv.Atoi(n)
		if err != nil || bits < 8 || bits > 256 || bits%8 != 0 || n[0] == '0' {
			return typeInfo{}, bad
		}
		return typeInfo{kind: kind, bits: bits}, nil
	case strings.HasPrefix(t, "bytes"):
		n, err := strconv.Atoi(strings.TrimPrefix(t, "bytes"))
		if err != nil || n < 1 || n > 32 {
			return typeInfo{}, bad
		}
		return typeInfo{kind: "fixedbytes", size: n}, nil
	}
	return typeInfo{}, bad
}

// EncodeCall builds call data: the selector, then the arguments. Each
// argument is JSON: addresses, byte strings and numbers as text ("0x...",
// "1000"), booleans as true or false, strings as text.
func EncodeCall(f Function, args []json.RawMessage) ([]byte, error) {
	if len(args) != len(f.Inputs) {
		return nil, fmt.Errorf("evm: %s takes %d arguments, got %d", f.Signature(), len(f.Inputs), len(args))
	}
	head := make([]byte, 0, 32*len(args))
	var tail []byte
	for i, t := range f.Inputs {
		ti, _ := abiType(t)
		word, dyn, err := encodeArg(ti, args[i])
		if err != nil {
			return nil, fmt.Errorf("evm: argument %d (%s): %w", i+1, t, err)
		}
		if ti.dynamic {
			head = append(head, uintWord(new(big.Int).SetInt64(int64(32*len(args)+len(tail))))...)
			tail = append(tail, dyn...)
		} else {
			head = append(head, word...)
		}
	}
	sel := f.Selector()
	return append(append(sel[:], head...), tail...), nil
}

func uintWord(n *big.Int) []byte {
	w := make([]byte, 32)
	n.FillBytes(w)
	return w
}

var two256 = new(big.Int).Lsh(big.NewInt(1), 256)

func encodeArg(t typeInfo, raw json.RawMessage) (word, dyn []byte, err error) {
	switch t.kind {
	case "bool":
		var b bool
		if json.Unmarshal(raw, &b) != nil {
			return nil, nil, errors.New("expected true or false")
		}
		w := make([]byte, 32)
		if b {
			w[31] = 1
		}
		return w, nil, nil
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		// Numbers may come as JSON numbers when they are small integers.
		var n json.Number
		if (t.kind == "uint" || t.kind == "int") && json.Unmarshal(raw, &n) == nil {
			s = n.String()
		} else {
			return nil, nil, errors.New("expected text")
		}
	}
	switch t.kind {
	case "address":
		a, err := ParseAddress(s)
		if err != nil {
			return nil, nil, errors.New("not an address")
		}
		w := make([]byte, 32)
		copy(w[12:], a[:])
		return w, nil, nil
	case "uint", "int":
		n, ok := new(big.Int).SetString(s, 0)
		if !ok || strings.ContainsAny(s, ".eE") {
			return nil, nil, errors.New("not a whole number")
		}
		limit := new(big.Int).Lsh(big.NewInt(1), uint(t.bits))
		if t.kind == "uint" {
			if n.Sign() < 0 || n.Cmp(limit) >= 0 {
				return nil, nil, errors.New("out of range")
			}
			return uintWord(n), nil, nil
		}
		half := new(big.Int).Rsh(limit, 1)
		if n.Cmp(half) >= 0 || n.Cmp(new(big.Int).Neg(half)) < 0 {
			return nil, nil, errors.New("out of range")
		}
		if n.Sign() < 0 {
			n = new(big.Int).Add(n, two256)
		}
		return uintWord(n), nil, nil
	case "fixedbytes":
		b, err := hexBytes(s)
		if err != nil || len(b) != t.size {
			return nil, nil, fmt.Errorf("expected %d bytes as 0x hex", t.size)
		}
		w := make([]byte, 32)
		copy(w, b)
		return w, nil, nil
	case "bytes", "string":
		b := []byte(s)
		if t.kind == "bytes" {
			if b, err = hexBytes(s); err != nil {
				return nil, nil, errors.New("expected 0x hex")
			}
		}
		out := uintWord(big.NewInt(int64(len(b))))
		padded := make([]byte, (len(b)+31)/32*32)
		copy(padded, b)
		return nil, append(out, padded...), nil
	}
	return nil, nil, errors.New("unsupported type")
}

func hexBytes(s string) ([]byte, error) {
	if !strings.HasPrefix(s, "0x") {
		return nil, errors.New("no 0x")
	}
	return hex.DecodeString(s[2:])
}

// Word encodes static values for building calls in Go.
func AddressWord(a [20]byte) json.RawMessage {
	b, _ := json.Marshal(ChecksumAddress(a))
	return b
}

func UintWord(n *big.Int) json.RawMessage {
	b, _ := json.Marshal(n.String())
	return b
}

// MustFunction parses a signature known at compile time.
func MustFunction(sig string) Function {
	f, err := ParseFunction(sig)
	if err != nil {
		panic(err)
	}
	return f
}

// DecodeUint reads the first word of a call's answer as a number.
func DecodeUint(ret []byte) (*big.Int, error) {
	if len(ret) < 32 {
		return nil, errors.New("evm: the answer is shorter than one word")
	}
	return new(big.Int).SetBytes(ret[:32]), nil
}
