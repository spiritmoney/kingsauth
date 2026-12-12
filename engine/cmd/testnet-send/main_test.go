package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// fakeNode is a stand-in Base Sepolia node. It decodes every raw
// transaction it receives and recovers the signer itself, the way a real
// node would, without trusting anything the script says.
type fakeNode struct {
	mu      sync.Mutex
	balance *big.Int
	sent    [][]byte
	senders [][20]byte
}

func (n *fakeNode) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID     int               `json:"id"`
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
	}
	json.NewDecoder(r.Body).Decode(&req)
	n.mu.Lock()
	defer n.mu.Unlock()
	var result any
	var rpcErr any
	switch req.Method {
	case "eth_chainId":
		result = "0x14a34" // 84532
	case "eth_getBalance":
		result = fmt.Sprintf("0x%x", n.balance)
	case "eth_getTransactionCount":
		result = fmt.Sprintf("0x%x", len(n.sent))
	case "eth_maxPriorityFeePerGas":
		result = "0xf4240"
	case "eth_getBlockByNumber":
		result = map[string]string{"baseFeePerGas": "0x3b9aca00"}
	case "eth_sendRawTransaction":
		var s string
		json.Unmarshal(req.Params[0], &s)
		raw, _ := hex.DecodeString(strings.TrimPrefix(s, "0x"))
		from, err := recoverRaw(raw)
		if err != nil {
			rpcErr = map[string]any{"code": -32000, "message": err.Error()}
			break
		}
		n.sent = append(n.sent, raw)
		n.senders = append(n.senders, from)
		result = fmt.Sprintf("0x%x", evm.Keccak256(raw))
	case "eth_getTransactionReceipt":
		result = map[string]string{"status": "0x1", "blockNumber": "0x10"}
	default:
		rpcErr = map[string]any{"code": -32601, "message": "method not found"}
	}
	json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": result, "error": rpcErr})
}

func TestFirstRunAsksForFundsThenSends(t *testing.T) {
	node := &fakeNode{balance: big.NewInt(0)}
	srv := httptest.NewServer(node)
	defer srv.Close()
	c := config{chain: "base-sepolia", rpcURL: srv.URL, dir: t.TempDir(), value: "0", pair: "device,app", wait: time.Second}

	var out bytes.Buffer
	if err := run(context.Background(), c, &out); !errors.Is(err, errNeedsFunds) {
		t.Fatalf("first run: %v\n%s", err, out.String())
	}
	if !strings.Contains(out.String(), "New wallet created") {
		t.Fatalf("first run output:\n%s", out.String())
	}

	node.balance = big.NewInt(1e17)
	for i, pair := range []string{"device,app", "app,backup"} {
		out.Reset()
		c.pair = pair
		if err := run(context.Background(), c, &out); err != nil {
			t.Fatalf("%s: %v\n%s", pair, err, out.String())
		}
		if len(node.sent) != i+1 {
			t.Fatalf("node received %d transactions", len(node.sent))
		}
		hash := fmt.Sprintf("0x%x", evm.Keccak256(node.sent[i]))
		if !strings.Contains(out.String(), "https://sepolia.basescan.org/tx/"+hash) {
			t.Fatalf("no explorer link for %s:\n%s", hash, out.String())
		}
		wallet := strings.Fields(strings.SplitN(out.String(), "Wallet", 2)[1])[0]
		if evm.ChecksumAddress(node.senders[i]) != wallet {
			t.Fatalf("node recovered %s, wallet is %s", evm.ChecksumAddress(node.senders[i]), wallet)
		}
		t.Log(strings.TrimSpace(out.String()))
	}
}

func TestRefusesMainnet(t *testing.T) {
	c := config{chain: "base", rpcURL: "http://127.0.0.1:1", dir: t.TempDir(), value: "0", pair: "device,app"}
	if err := run(context.Background(), c, &bytes.Buffer{}); err == nil || !strings.Contains(err.Error(), "testnet") {
		t.Fatalf("got %v", err)
	}
}

// recoverRaw decodes a signed type-2 transaction and recovers its signer.
func recoverRaw(raw []byte) ([20]byte, error) {
	if len(raw) == 0 || raw[0] != 0x02 {
		return [20]byte{}, errors.New("not a type 2 transaction")
	}
	items, rest, err := rlpList(raw[1:])
	if err != nil || len(rest) != 0 || len(items) != 12 {
		return [20]byte{}, errors.New("bad transaction encoding")
	}
	num := func(b []byte) *big.Int { return new(big.Int).SetBytes(b) }
	tx := &evm.Tx{
		ChainID:              num(items[0]),
		Nonce:                num(items[1]).Uint64(),
		MaxPriorityFeePerGas: num(items[2]),
		MaxFeePerGas:         num(items[3]),
		Gas:                  num(items[4]).Uint64(),
		Value:                num(items[6]),
		Data:                 items[7],
	}
	if len(items[5]) == 20 {
		var to [20]byte
		copy(to[:], items[5])
		tx.To = &to
	}
	if err := tx.Validate(); err != nil {
		return [20]byte{}, err
	}
	return tx.Sender(evm.Signature{YParity: byte(num(items[9]).Uint64()), R: num(items[10]), S: num(items[11])})
}

// rlpList decodes one RLP list into the byte strings it holds. Nested
// lists (the access list) come back as their raw payload.
func rlpList(b []byte) (items [][]byte, rest []byte, err error) {
	payload, rest, err := rlpItem(b, true)
	if err != nil {
		return nil, nil, err
	}
	for len(payload) > 0 {
		isList := payload[0] >= 0xc0
		var it []byte
		it, payload, err = rlpItem(payload, isList)
		if err != nil {
			return nil, nil, err
		}
		items = append(items, it)
	}
	return items, rest, nil
}

func rlpItem(b []byte, list bool) (payload, rest []byte, err error) {
	if len(b) == 0 {
		return nil, nil, errors.New("rlp: empty")
	}
	p := b[0]
	short, long := byte(0x80), byte(0xb7)
	if list {
		short, long = 0xc0, 0xf7
	}
	switch {
	case !list && p < 0x80:
		return b[:1], b[1:], nil
	case p >= short && p <= long:
		n := int(p - short)
		if len(b) < 1+n {
			return nil, nil, errors.New("rlp: short")
		}
		return b[1 : 1+n], b[1+n:], nil
	case p > long && (list || p < 0xc0):
		ll := int(p - long)
		if len(b) < 1+ll {
			return nil, nil, errors.New("rlp: short")
		}
		n := int(new(big.Int).SetBytes(b[1 : 1+ll]).Int64())
		if len(b) < 1+ll+n {
			return nil, nil, errors.New("rlp: short")
		}
		return b[1+ll : 1+ll+n], b[1+ll+n:], nil
	}
	return nil, nil, errors.New("rlp: wrong kind")
}
