package evm

import "math/big"

// RLP encoding, the serialization EVM chains use for transactions.

type rlpList []any

func rlpEncode(v any) []byte {
	switch x := v.(type) {
	case []byte:
		if len(x) == 1 && x[0] < 0x80 {
			return []byte{x[0]}
		}
		return append(rlpHeader(0x80, len(x)), x...)
	case *big.Int:
		if x == nil || x.Sign() == 0 {
			return []byte{0x80}
		}
		return rlpEncode(x.Bytes())
	case uint64:
		return rlpEncode(new(big.Int).SetUint64(x))
	case rlpList:
		var body []byte
		for _, item := range x {
			body = append(body, rlpEncode(item)...)
		}
		return append(rlpHeader(0xc0, len(body)), body...)
	}
	panic("rlp: unsupported type")
}

func rlpHeader(base byte, n int) []byte {
	if n < 56 {
		return []byte{base + byte(n)}
	}
	l := new(big.Int).SetInt64(int64(n)).Bytes()
	return append([]byte{base + 55 + byte(len(l))}, l...)
}
