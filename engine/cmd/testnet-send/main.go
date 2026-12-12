// Command testnet-send proves that split keys can move funds: it creates a
// 2-of-3 wallet, signs an EVM transaction with two of the three shares,
// checks the recovered sender, broadcasts it on a testnet and prints the
// explorer link.
//
// Testnets only. Shares are written to disk unencrypted so the script can
// be run again after the wallet is funded.
//
// Usage:
//
//	go run ./cmd/testnet-send -rpc https://<base-sepolia-rpc> [-chain base-sepolia]
//
// First run: creates the wallet, prints its address and stops. Send it a
// little test ETH from a faucet, then run the same command again.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
)

type config struct {
	chain  string
	rpcURL string
	dir    string
	to     string
	value  string
	pair   string
	wait   time.Duration
}

// errNeedsFunds means the wallet exists but cannot pay for gas yet.
var errNeedsFunds = errors.New("wallet needs test funds")

func main() {
	var c config
	flag.StringVar(&c.chain, "chain", "base-sepolia", "testnet key, such as base-sepolia or ethereum-sepolia")
	flag.StringVar(&c.rpcURL, "rpc", os.Getenv("KINGSAUTH_RPC_URL"), "JSON-RPC address for the chain (or KINGSAUTH_RPC_URL)")
	flag.StringVar(&c.dir, "shares", ".testnet-shares", "folder for the three testnet key shares")
	flag.StringVar(&c.to, "to", "", "recipient address (default: the wallet itself)")
	flag.StringVar(&c.value, "value", "0", "amount to send, in wei")
	flag.StringVar(&c.pair, "pair", "device,app", "which two shares sign: two of device, app, backup")
	flag.DurationVar(&c.wait, "wait", 2*time.Minute, "how long to wait for the transaction to be included (0 to skip)")
	flag.Parse()

	err := run(context.Background(), c, os.Stdout)
	switch {
	case errors.Is(err, errNeedsFunds):
		os.Exit(2)
	case err != nil:
		fmt.Fprintln(os.Stderr, "testnet-send:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, c config, out io.Writer) error {
	chain, ok := evm.ChainByKey(c.chain)
	if !ok {
		return fmt.Errorf("unknown chain %q", c.chain)
	}
	if !chain.Testnet {
		return fmt.Errorf("%s is not a testnet; this script only runs on testnets", chain.Name)
	}
	if c.rpcURL == "" {
		return errors.New("give the chain's JSON-RPC address with -rpc or KINGSAUTH_RPC_URL")
	}
	a, b, err := parsePair(c.pair)
	if err != nil {
		return err
	}
	value, ok := new(big.Int).SetString(c.value, 10)
	if !ok || value.Sign() < 0 {
		return errors.New("-value must be a whole number of wei")
	}

	shares, created, err := loadOrCreate(ctx, c.dir, out)
	if err != nil {
		return err
	}
	wallet := shares[mpc.Device].Address()
	walletHex := evm.ChecksumAddress(wallet)
	to := wallet
	if c.to != "" {
		if to, err = evm.ParseAddress(c.to); err != nil {
			return err
		}
	}

	rpc := &rpcClient{url: c.rpcURL}
	chainID, err := rpc.bigCall(ctx, "eth_chainId")
	if err != nil {
		return err
	}
	if chainID.Uint64() != chain.ID {
		return fmt.Errorf("the RPC address serves chain %s, not %s (%d)", chainID, chain.Name, chain.ID)
	}

	fmt.Fprintf(out, "Wallet  %s on %s\n", walletHex, chain.Name)
	balance, err := rpc.bigCall(ctx, "eth_getBalance", walletHex, "pending")
	if err != nil {
		return err
	}
	nonce, err := rpc.bigCall(ctx, "eth_getTransactionCount", walletHex, "pending")
	if err != nil {
		return err
	}
	tip, err := rpc.bigCall(ctx, "eth_maxPriorityFeePerGas")
	if err != nil {
		return err
	}
	baseFee, err := rpc.baseFee(ctx)
	if err != nil {
		return err
	}
	maxFee := new(big.Int).Add(new(big.Int).Mul(baseFee, big.NewInt(2)), tip)

	tx := &evm.Tx{
		ChainID:              new(big.Int).SetUint64(chain.ID),
		Nonce:                nonce.Uint64(),
		MaxPriorityFeePerGas: tip,
		MaxFeePerGas:         maxFee,
		Gas:                  21000,
		To:                   &to,
		Value:                value,
	}
	need := new(big.Int).Add(value, new(big.Int).Mul(maxFee, big.NewInt(int64(tx.Gas))))
	fmt.Fprintf(out, "Balance %s wei, needs up to %s wei\n", balance, need)
	if balance.Cmp(need) < 0 {
		if created {
			fmt.Fprintln(out, "\nNew wallet created. Send it a little test ETH from a faucet, then run this again.")
		} else {
			fmt.Fprintln(out, "\nNot enough test funds yet. Send some to the wallet above, then run this again.")
		}
		return errNeedsFunds
	}

	start := time.Now()
	raw, sig, err := mpc.SignTx(ctx, tx, shares[a], shares[b])
	if err != nil {
		return err
	}
	sender, err := tx.Sender(sig)
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "Signed  by the %s and %s shares in %v; recovered sender %s\n",
		a, b, time.Since(start).Round(time.Millisecond), evm.ChecksumAddress(sender))
	if sender != wallet {
		return errors.New("recovered sender is not the wallet; nothing was sent")
	}

	want := tx.Hash(sig)
	var got string
	if err := rpc.call(ctx, &got, "eth_sendRawTransaction", "0x"+fmt.Sprintf("%x", raw)); err != nil {
		return err
	}
	wantHex := fmt.Sprintf("0x%x", want)
	if !strings.EqualFold(got, wantHex) {
		return fmt.Errorf("node returned hash %s, expected %s", got, wantHex)
	}
	fmt.Fprintf(out, "Sent    %s\n", wantHex)
	fmt.Fprintf(out, "Explorer %s/tx/%s\n", chain.Explorer, wantHex)

	if c.wait > 0 {
		status, block, err := rpc.waitReceipt(ctx, wantHex, c.wait)
		if err != nil {
			fmt.Fprintf(out, "Not confirmed yet: %v\n", err)
			return nil
		}
		if status != 1 {
			return fmt.Errorf("transaction was included in block %d but failed", block)
		}
		fmt.Fprintf(out, "Included in block %d\n", block)
	}
	return nil
}

func parsePair(s string) (mpc.Party, mpc.Party, error) {
	names := strings.Split(s, ",")
	if len(names) != 2 {
		return 0, 0, errors.New("-pair needs exactly two of device, app, backup")
	}
	var ps [2]mpc.Party
	for i, n := range names {
		switch strings.TrimSpace(n) {
		case "device":
			ps[i] = mpc.Device
		case "app":
			ps[i] = mpc.App
		case "backup":
			ps[i] = mpc.Backup
		default:
			return 0, 0, fmt.Errorf("unknown share %q", n)
		}
	}
	if ps[0] == ps[1] {
		return 0, 0, errors.New("-pair needs two different shares")
	}
	return ps[0], ps[1], nil
}

func loadOrCreate(ctx context.Context, dir string, out io.Writer) (map[mpc.Party]*mpc.Share, bool, error) {
	all := []mpc.Party{mpc.Device, mpc.App, mpc.Backup}
	path := func(p mpc.Party) string { return filepath.Join(dir, p.String()+".share.json") }

	shares := map[mpc.Party]*mpc.Share{}
	for _, p := range all {
		b, err := os.ReadFile(path(p))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, false, err
		}
		s, err := mpc.UnmarshalShare(b)
		if err != nil {
			return nil, false, fmt.Errorf("%s: %w", path(p), err)
		}
		if s.Party() != p {
			return nil, false, fmt.Errorf("%s holds the %s share", path(p), s.Party())
		}
		shares[p] = s
	}
	switch len(shares) {
	case 3:
		for _, s := range shares {
			if s.Address() != shares[mpc.Device].Address() {
				return nil, false, errors.New("the share files belong to different wallets")
			}
		}
		return shares, false, nil
	case 0:
	default:
		return nil, false, fmt.Errorf("%s holds only some of the shares; remove it to start over", dir)
	}

	fmt.Fprintln(out, "Creating a 2-of-3 wallet (device, app, backup)...")
	start := time.Now()
	shares, st, err := mpc.GenerateKey(ctx)
	if err != nil {
		return nil, false, err
	}
	fmt.Fprintf(out, "Created in %v: %d messages, %d KB between the parties\n",
		time.Since(start).Round(time.Millisecond), st.Messages, st.Bytes/1024)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, false, err
	}
	for _, p := range all {
		b, err := shares[p].MarshalBinary()
		if err != nil {
			return nil, false, err
		}
		if err := os.WriteFile(path(p), b, 0o600); err != nil {
			return nil, false, err
		}
	}
	fmt.Fprintf(out, "Shares saved in %s (testnet only: not encrypted)\n", dir)
	return shares, true, nil
}
