package evm

import (
	"encoding/hex"
	"encoding/json"
	"testing"
)

// Expected values come from Foundry's `cast calldata`.
func TestEncodeCall(t *testing.T) {
	cases := []struct {
		sig  string
		args string
		want string
	}{
		{"baz(uint32,bool)", `[69, true]`, "cdcd77c000000000000000000000000000000000000000000000000000000000000000450000000000000000000000000000000000000000000000000000000000000001"},
		{"f(string,bytes,int16,address,bytes3)", `["hello","0x0102","-5","0x000000000000000000000000000000000000dEaD","0x616263"]`,
			"2b2f933d00000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000000e0fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffb000000000000000000000000000000000000000000000000000000000000dead6162630000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000568656c6c6f00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000020102000000000000000000000000000000000000000000000000000000000000"},
	}
	for _, c := range cases {
		f, err := ParseFunction(c.sig)
		if err != nil {
			t.Fatal(err)
		}
		var args []json.RawMessage
		_ = json.Unmarshal([]byte(c.args), &args)
		got, err := EncodeCall(f, args)
		if err != nil {
			t.Fatal(err)
		}
		if hex.EncodeToString(got) != c.want {
			t.Errorf("%s:\n got %x\nwant %s", c.sig, got, c.want)
		}
	}
	if sel := MustFunction("transfer(address,uint256)").Selector(); hex.EncodeToString(sel[:]) != "a9059cbb" {
		t.Errorf("transfer selector %x", sel)
	}
	for _, bad := range []string{"transfer", "transfer(address, uint256)", "f(uint)", "f(uint7)", "f(uint264)", "f(bytes33)", "f(address[])", "1f()", "f(tuple)"} {
		if _, err := ParseFunction(bad); err == nil {
			t.Errorf("%q should be refused", bad)
		}
	}
	f := MustFunction("f(uint8,int8)")
	for _, args := range []string{`["256","0"]`, `["-1","0"]`, `["0","128"]`, `["0","-129"]`, `["1.5","0"]`, `["0"]`} {
		var a []json.RawMessage
		_ = json.Unmarshal([]byte(args), &a)
		if _, err := EncodeCall(f, a); err == nil {
			t.Errorf("%s should be refused", args)
		}
	}
}
