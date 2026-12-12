package engine

import (
	"encoding/binary"
	"errors"
	"math"
)

// A small, strict CBOR decoder (RFC 8949) for what WebAuthn sends:
// attestation objects and COSE keys. Standard library only. Every length is
// checked against the bytes that remain, and nesting is limited, so hostile
// input cannot make it allocate or recurse without bound.

var errCBOR = errors.New("cbor: malformed input")

const cborMaxDepth = 16

// cborDecode decodes one item from the start of b and reports how many
// bytes it used. Integers decode to int64, byte strings to []byte, text to
// string, arrays to []any and maps to map[any]any with int64 or string keys.
func cborDecode(b []byte) (any, int, error) {
	d := cborDecoder{b: b}
	v, err := d.item(0)
	return v, d.i, err
}

type cborDecoder struct {
	b []byte
	i int
}

func (d *cborDecoder) head() (major byte, arg uint64, err error) {
	if d.i >= len(d.b) {
		return 0, 0, errCBOR
	}
	c := d.b[d.i]
	d.i++
	major, info := c>>5, c&0x1f
	switch {
	case info < 24:
		return major, uint64(info), nil
	case info == 24:
		if d.i+1 > len(d.b) {
			return 0, 0, errCBOR
		}
		arg = uint64(d.b[d.i])
		d.i++
	case info == 25:
		if d.i+2 > len(d.b) {
			return 0, 0, errCBOR
		}
		arg = uint64(binary.BigEndian.Uint16(d.b[d.i:]))
		d.i += 2
	case info == 26:
		if d.i+4 > len(d.b) {
			return 0, 0, errCBOR
		}
		arg = uint64(binary.BigEndian.Uint32(d.b[d.i:]))
		d.i += 4
	case info == 27:
		if d.i+8 > len(d.b) {
			return 0, 0, errCBOR
		}
		arg = binary.BigEndian.Uint64(d.b[d.i:])
		d.i += 8
	default:
		// 28 to 30 are reserved; 31 is indefinite length, which WebAuthn
		// data never uses.
		return 0, 0, errCBOR
	}
	return major, arg, nil
}

func (d *cborDecoder) item(depth int) (any, error) {
	if depth > cborMaxDepth {
		return nil, errCBOR
	}
	major, arg, err := d.head()
	if err != nil {
		return nil, err
	}
	switch major {
	case 0:
		if arg > math.MaxInt64 {
			return nil, errCBOR
		}
		return int64(arg), nil
	case 1:
		if arg > math.MaxInt64 {
			return nil, errCBOR
		}
		return -1 - int64(arg), nil
	case 2, 3:
		if arg > uint64(len(d.b)-d.i) {
			return nil, errCBOR
		}
		s := d.b[d.i : d.i+int(arg)]
		d.i += int(arg)
		if major == 3 {
			return string(s), nil
		}
		return append([]byte(nil), s...), nil
	case 4:
		// Each element needs at least one byte.
		if arg > uint64(len(d.b)-d.i) {
			return nil, errCBOR
		}
		out := make([]any, 0, arg)
		for range arg {
			v, err := d.item(depth + 1)
			if err != nil {
				return nil, err
			}
			out = append(out, v)
		}
		return out, nil
	case 5:
		if arg > uint64(len(d.b)-d.i)/2 {
			return nil, errCBOR
		}
		out := make(map[any]any, arg)
		for range arg {
			k, err := d.item(depth + 1)
			if err != nil {
				return nil, err
			}
			switch k.(type) {
			case int64, string:
			default:
				return nil, errCBOR
			}
			if _, dup := out[k]; dup {
				return nil, errCBOR
			}
			v, err := d.item(depth + 1)
			if err != nil {
				return nil, err
			}
			out[k] = v
		}
		return out, nil
	case 6:
		// A tag: keep the tagged value.
		return d.item(depth + 1)
	default: // 7: simple values and floats
		switch arg {
		case 20:
			return false, nil
		case 21:
			return true, nil
		case 22, 23:
			return nil, nil
		}
		return nil, errCBOR
	}
}
