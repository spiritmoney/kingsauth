# tss-lib, trimmed for KingsAuth

This is a copy of the packages of `github.com/KarpelesLab/tss-lib/v2` v2.5.0
(MIT, see LICENSE) that the DKLs23 protocol (`dklstss`) needs, used through
a `replace` line in `engine/go.mod`. It exists only to make the wallet
WebAssembly file smaller. The protocol code is unchanged.

Changes from upstream, all in `common` and `tss`:

- `common/logger.go`: the logger discards everything, which removes
  `github.com/ipfs/go-log`, zap and opentracing.
- `common/signature.pb.go`, `tss/message.pb.go`, `tss/wire.go`: removed.
  They hold protobuf message types that DKLs23 does not use; it exchanges
  JSON messages (`tss/json.go`).
- `tss/message.go`: keeps the message interfaces without protobuf, and
  defines `MessageWrapper_PartyID` as a plain struct with the same JSON
  field names, so keys saved before this change load unchanged.
- Packages DKLs23 does not use, and tests outside `dklstss`, are left out.

One change outside trimming, made for wallet steps kept in the store
(Phase 3): it routes randomness, and leaves the protocol's arithmetic and
messages as they were.

- `crypto/ot/ole/mul.go`: `AliceStep1WithRand` takes the random source for
  the pad bits; `AliceStep1` calls it with `crypto/rand`, as before.
- `dklstss/signing_party.go`: the signing party passes its own
  `params.Rand()` to `AliceStep1WithRand`. Every other random draw of the
  keygen, signing and resharing parties already came from `params.Rand()`
  or `params.PartialKeyRand()`. With both pointed at a seeded stream, a
  party given the same messages sends the same messages, which lets the
  wallet service rebuild a run in another process
  (`engine/wallet/mpc/seed.go`).

`dklstss` tests run against this copy: `cd engine && go test ./third_party/tss-lib/dklstss`.
To compare with upstream: `diff -r` against the module cache copy of v2.5.0.
