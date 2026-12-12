// Package safe builds smart accounts for KingsAuth wallets: a Safe v1.4.1
// owned by the wallet's split key, run through the Safe4337Module and the
// EntryPoint v0.7. It uses only contracts Safe already deployed and had
// audited, at the addresses Safe publishes; KingsAuth deploys and owns no
// contract of its own.
//
// The account's address is known before it exists (counterfactual): it
// follows from the owner alone. The first user operation carries the
// factory call that deploys it.
//
// Like the evm package, it uses the standard library only and does no I/O.
package safe

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"math/big"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// The audited contracts, at the addresses Safe publishes in
// safe-deployments (v1.4.1) and safe-modules-deployments
// (safe-4337-module v0.3.0). The EntryPoint is the v0.7 one.
var (
	SafeL2            = addr("0x29fcB43b46531BcA003ddC8FCB67FFE91900C762")
	ProxyFactory      = addr("0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67")
	ModuleSetup       = addr("0x2dd68b007B46fBe91B9A7c3EDa5A7a1063cB5b47")
	Module            = addr("0x75cf11467937ce3F2f357CE24ffc3DBF8fD5c226")
	EntryPoint        = addr("0x0000000071727De22E5E9d8BAf0edAc6f37da032")
	MultiSendCallOnly = addr("0x9641d764fc13c8B624c04430C7356C1C7C8102e2")
)

// Reserved reports whether an address is one of the contracts that run
// smart accounts. Apps may not list them as contracts to call: a call from
// an account to its own module or to the AllowanceModule could change who
// controls it.
func Reserved(a [20]byte) bool {
	switch a {
	case SafeL2, ProxyFactory, ModuleSetup, Module, EntryPoint, MultiSendCallOnly:
		return true
	}
	for _, m := range AllowanceModules {
		if a == m {
			return true
		}
	}
	return false
}

// CodeHashes are the runtime code hashes Safe publishes for the contracts
// without constructor values baked in. The service checks them on chain
// before the first deployment.
var CodeHashes = map[[20]byte]string{
	SafeL2:            "b1f926978a0f44a2c0ec8fe822418ae969bd8c3f18d61e5103100339894f81ff",
	ProxyFactory:      "50c3cdc4074750a7a974204a716c999edd37482f907608d960b2b025ee0b3317",
	MultiSendCallOnly: "ecd5bd14a08c5d2122379900b2f272bdf107a7e92423c10dd5fe3254386c9939",
}

// proxyCreationCode is SafeProxy's creation code as SafeProxyFactory
// v1.4.1 holds it (its proxyCreationCode()).
var proxyCreationCode = mustHex("608060405234801561001057600080fd5b506040516101e63803806101e68339818101604052602081101561003357600080fd5b8101908080519060200190929190505050600073ffffffffffffffffffffffffffffffffffffffff168173ffffffffffffffffffffffffffffffffffffffff1614156100ca576040517f08c379a00000000000000000000000000000000000000000000000000000000081526004018080602001828103825260228152602001806101c46022913960400191505060405180910390fd5b806000806101000a81548173ffffffffffffffffffffffffffffffffffffffff021916908373ffffffffffffffffffffffffffffffffffffffff1602179055505060ab806101196000396000f3fe608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033496e76616c69642073696e676c65746f6e20616464726573732070726f7669646564")

var (
	fnCreateProxy   = evm.MustFunction("createProxyWithNonce(address,bytes,uint256)")
	fnExecuteUserOp = evm.MustFunction("executeUserOp(address,uint256,bytes,uint8)")
	fnMultiSend     = evm.MustFunction("multiSend(bytes)")
	fnGetNonce      = evm.MustFunction("getNonce(address,uint192)")
	safeOpTypeHash  = evm.Keccak256([]byte("SafeOp(address safe,uint256 nonce,bytes initCode,bytes callData,uint128 verificationGasLimit,uint128 callGasLimit,uint256 preVerificationGas,uint128 maxPriorityFeePerGas,uint128 maxFeePerGas,bytes paymasterAndData,uint48 validAfter,uint48 validUntil,address entryPoint)"))
	domainTypeHash  = evm.Keccak256([]byte("EIP712Domain(uint256 chainId,address verifyingContract)"))
)

// SaltNonce is fixed: one account per owner key, the same address on every
// chain that has the contracts.
const SaltNonce = 0

func addr(s string) [20]byte {
	a, err := evm.ParseAddress(s)
	if err != nil {
		panic(err)
	}
	return a
}

func mustHex(s string) []byte {
	b, err := hex.DecodeString(s)
	if err != nil {
		panic(err)
	}
	return b
}

func word(b []byte) []byte {
	w := make([]byte, 32)
	copy(w[32-len(b):], b)
	return w
}

func uword(n *big.Int) []byte {
	w := make([]byte, 32)
	n.FillBytes(w)
	return w
}

func hexArg(b []byte) json.RawMessage {
	j, _ := json.Marshal("0x" + hex.EncodeToString(b))
	return j
}

func addrList(as ...[20]byte) json.RawMessage {
	// address[] is not in the evm encoder's types, so encode it here: the
	// head offset is added by encodeWithArray.
	b := uword(big.NewInt(int64(len(as))))
	for _, a := range as {
		b = append(b, word(a[:])...)
	}
	return b
}

// Initializer is the Safe setup call for an account owned by owner alone:
// the module is enabled through SafeModuleSetup and set as fallback
// handler, so the account answers the EntryPoint.
func Initializer(owner [20]byte) []byte {
	enable := append(selector("enableModules(address[])"), uword(big.NewInt(32))...)
	enable = append(enable, addrList(Module)...)
	// setup(address[] owners, uint256 threshold, address to, bytes data,
	// address fallbackHandler, address paymentToken, uint256 payment,
	// address paymentReceiver), with owners and data dynamic.
	sel := selector("setup(address[],uint256,address,bytes,address,address,uint256,address)")
	head := []byte{}
	owners := addrList(owner)
	head = append(head, uword(big.NewInt(8*32))...)                    // owners offset
	head = append(head, uword(big.NewInt(1))...)                       // threshold
	head = append(head, word(ModuleSetup[:])...)                       // to
	head = append(head, uword(big.NewInt(int64(8*32+len(owners))))...) // data offset
	head = append(head, word(Module[:])...)                            // fallbackHandler
	head = append(head, make([]byte, 32*3)...)                         // no payment
	data := append(uword(big.NewInt(int64(len(enable)))), pad(enable)...)
	out := append(sel, head...)
	out = append(out, owners...)
	return append(out, data...)
}

func pad(b []byte) []byte {
	p := make([]byte, (len(b)+31)/32*32)
	copy(p, b)
	return p
}

// Address is the account's address for owner, whether deployed or not.
func Address(owner [20]byte) [20]byte {
	init := Initializer(owner)
	ih := evm.Keccak256(init)
	salt := evm.Keccak256(ih[:], uword(big.NewInt(SaltNonce)))
	code := evm.Keccak256(proxyCreationCode, word(SafeL2[:]))
	h := evm.Keccak256([]byte{0xff}, ProxyFactory[:], salt[:], code[:])
	var a [20]byte
	copy(a[:], h[12:])
	return a
}

// FactoryData is the factory call that deploys the account.
func FactoryData(owner [20]byte) []byte {
	d, _ := evm.EncodeCall(fnCreateProxy, []json.RawMessage{
		evm.AddressWord(SafeL2), hexArg(Initializer(owner)), evm.UintWord(big.NewInt(SaltNonce)),
	})
	return d
}

// Call is one call the account makes.
type Call struct {
	To    [20]byte
	Value *big.Int
	Data  []byte
}

// CallData is the user operation's call data for one call or a batch.
// One call goes straight out; a batch goes through MultiSendCallOnly by
// delegate call. MultiSendCallOnly makes plain calls only, so nothing in a
// batch can run code in the account's own context.
func CallData(calls []Call) ([]byte, error) {
	switch len(calls) {
	case 0:
		return nil, errors.New("safe: no calls")
	case 1:
		c := calls[0]
		return evm.EncodeCall(fnExecuteUserOp, []json.RawMessage{evm.AddressWord(c.To), evm.UintWord(c.Value), hexArg(c.Data), json.RawMessage(`"0"`)})
	}
	var packed []byte
	for _, c := range calls {
		packed = append(packed, 0) // operation: call
		packed = append(packed, c.To[:]...)
		packed = append(packed, uword(c.Value)...)
		packed = append(packed, uword(big.NewInt(int64(len(c.Data))))...)
		packed = append(packed, c.Data...)
	}
	ms, _ := evm.EncodeCall(fnMultiSend, []json.RawMessage{hexArg(packed)})
	return evm.EncodeCall(fnExecuteUserOp, []json.RawMessage{evm.AddressWord(MultiSendCallOnly), json.RawMessage(`"0"`), hexArg(ms), json.RawMessage(`"1"`)})
}

// NonceCall is the EntryPoint call that reads the account's next nonce.
func NonceCall(account [20]byte) []byte {
	d, _ := evm.EncodeCall(fnGetNonce, []json.RawMessage{evm.AddressWord(account), json.RawMessage(`"0"`)})
	return d
}
