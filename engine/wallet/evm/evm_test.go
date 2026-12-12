package evm

import (
	"crypto/rand"
	"encoding/hex"
	"math/big"
	"testing"
)

func h(s string) []byte { b, _ := hex.DecodeString(s); return b }

func TestKeccakVectors(t *testing.T) {
	cases := map[string]string{
		"":    "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
		"abc": "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45",
		// ERC-20 transfer selector source
		"transfer(address,uint256)": "a9059cbb2ab09eb219583f4a59a5d0623ade346d962bcd4e46b11da047c9049b",
	}
	for in, want := range cases {
		got := Keccak256([]byte(in))
		if hex.EncodeToString(got[:]) != want {
			t.Errorf("keccak(%q) = %x", in, got)
		}
	}
	// Input longer than one block.
	long := make([]byte, 200)
	a, b := Keccak256(long), Keccak256(long[:100], long[100:])
	if a != b {
		t.Error("split input hashes differently")
	}
}

func TestRLPVectors(t *testing.T) {
	cases := []struct {
		in   any
		want string
	}{
		{[]byte("dog"), "83646f67"},
		{rlpList{[]byte("cat"), []byte("dog")}, "c88363617483646f67"},
		{[]byte{}, "80"},
		{rlpList{}, "c0"},
		{uint64(0), "80"},
		{uint64(15), "0f"},
		{uint64(1024), "820400"},
		{[]byte("Lorem ipsum dolor sit amet, consectetur adipisicing elit"),
			"b8384c6f72656d20697073756d20646f6c6f722073697420616d65742c20636f6e7365637465747572206164697069736963696e6720656c6974"},
	}
	for _, c := range cases {
		if got := hex.EncodeToString(rlpEncode(c.in)); got != c.want {
			t.Errorf("rlp(%v) = %s, want %s", c.in, got, c.want)
		}
	}
}

// testSign is a plain single-key ECDSA signer used only to check the
// transaction format. Production signatures come from key splitting.
func testSign(priv *big.Int, digest [32]byte) Signature {
	e := new(big.Int).SetBytes(digest[:])
	for {
		k, _ := rand.Int(rand.Reader, curveN)
		if k.Sign() == 0 {
			continue
		}
		R := mul(generator, k)
		r := new(big.Int).Mod(R.x, curveN)
		if r.Sign() == 0 {
			continue
		}
		s := new(big.Int).Mul(r, priv)
		s.Add(s, e).Mul(s, new(big.Int).ModInverse(k, curveN)).Mod(s, curveN)
		if s.Sign() == 0 {
			continue
		}
		parity := byte(R.y.Bit(0))
		s, parity = NormalizeS(s, parity)
		return Signature{R: r, S: s, YParity: parity}
	}
}

func TestAddressFromKnownKey(t *testing.T) {
	priv := new(big.Int).SetBytes(h("4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"))
	pub := mul(generator, priv)
	if got := ChecksumAddress(Address(pub.x, pub.y)); got != "0x2c7536E3605D9C16a7a3D7b1898e529396a65c23" {
		t.Fatalf("address = %s", got)
	}
}

func TestEIP55(t *testing.T) {
	for _, s := range []string{
		"0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
		"0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
		"0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
		"0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
	} {
		a, err := ParseAddress(s)
		if err != nil || ChecksumAddress(a) != s {
			t.Errorf("%s: %v %s", s, err, ChecksumAddress(a))
		}
	}
	if _, err := ParseAddress("0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed"); err == nil {
		t.Error("bad checksum accepted")
	}
}

func TestTxSignRecover(t *testing.T) {
	priv := new(big.Int).SetBytes(h("4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"))
	pub := mul(generator, priv)
	to, _ := ParseAddress("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed")
	for _, c := range Chains {
		tx := &Tx{
			ChainID: new(big.Int).SetUint64(c.ID), Nonce: 7,
			MaxPriorityFeePerGas: big.NewInt(1_000_000_000), MaxFeePerGas: big.NewInt(30_000_000_000),
			Gas: 21000, To: &to, Value: big.NewInt(1_000_000_000_000_000),
		}
		if err := tx.Validate(); err != nil {
			t.Fatal(err)
		}
		sig := testSign(priv, tx.SigningHash())
		from, err := tx.Sender(sig)
		if err != nil || from != Address(pub.x, pub.y) {
			t.Fatalf("%s: recovered %x, %v", c.Key, from, err)
		}
		raw := tx.Encode(sig)
		if raw[0] != 0x02 {
			t.Fatal("not a type 2 transaction")
		}
	}
}

func TestRejectsHighS(t *testing.T) {
	var d [32]byte
	s := new(big.Int).Add(halfN, big.NewInt(1))
	if _, err := Recover(d, big.NewInt(1), s, 0); err == nil {
		t.Fatal("high-s signature accepted")
	}
}
