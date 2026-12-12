package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"time"
)

// rpcClient is a minimal Ethereum JSON-RPC client: just the calls this
// script needs.
type rpcClient struct {
	url  string
	next int
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func (c *rpcClient) call(ctx context.Context, out any, method string, params ...any) error {
	if params == nil {
		params = []any{}
	}
	c.next++
	body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": c.next, "method": method, "params": params})
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: RPC answered HTTP %d", method, resp.StatusCode)
	}
	var r struct {
		Result json.RawMessage `json:"result"`
		Error  *rpcError       `json:"error"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&r); err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	if r.Error != nil {
		return fmt.Errorf("%s: %s (code %d)", method, r.Error.Message, r.Error.Code)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(r.Result, out)
}

func parseQuantity(s string) (*big.Int, error) {
	if !strings.HasPrefix(s, "0x") {
		return nil, fmt.Errorf("not a hex quantity: %q", s)
	}
	n, ok := new(big.Int).SetString(s[2:], 16)
	if !ok {
		return nil, fmt.Errorf("not a hex quantity: %q", s)
	}
	return n, nil
}

func (c *rpcClient) bigCall(ctx context.Context, method string, params ...any) (*big.Int, error) {
	var s string
	if err := c.call(ctx, &s, method, params...); err != nil {
		return nil, err
	}
	n, err := parseQuantity(s)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", method, err)
	}
	return n, nil
}

func (c *rpcClient) baseFee(ctx context.Context) (*big.Int, error) {
	var block struct {
		BaseFee string `json:"baseFeePerGas"`
	}
	if err := c.call(ctx, &block, "eth_getBlockByNumber", "latest", false); err != nil {
		return nil, err
	}
	if block.BaseFee == "" {
		return nil, errors.New("the chain reports no base fee; EIP-1559 is required")
	}
	return parseQuantity(block.BaseFee)
}

// waitReceipt polls until the transaction is included or the time is up.
func (c *rpcClient) waitReceipt(ctx context.Context, hash string, limit time.Duration) (status, block uint64, err error) {
	deadline := time.Now().Add(limit)
	for {
		var r *struct {
			Status      string `json:"status"`
			BlockNumber string `json:"blockNumber"`
		}
		if err := c.call(ctx, &r, "eth_getTransactionReceipt", hash); err != nil {
			return 0, 0, err
		}
		if r != nil && r.BlockNumber != "" {
			s, err := parseQuantity(r.Status)
			if err != nil {
				return 0, 0, err
			}
			b, err := parseQuantity(r.BlockNumber)
			if err != nil {
				return 0, 0, err
			}
			return s.Uint64(), b.Uint64(), nil
		}
		if time.Now().After(deadline) {
			return 0, 0, fmt.Errorf("no receipt after %v", limit)
		}
		select {
		case <-ctx.Done():
			return 0, 0, ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}
