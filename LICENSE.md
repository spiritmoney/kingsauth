# Licences

KingsAuth has two parts, and each has its own licence.

| Part | Where | Licence |
| --- | --- | --- |
| The engine: `engine.wasm`, `engine-enterprise.wasm`, `wallet.wasm` and the Go source in `engine/` | `engine/`, and the `dist/` folder of each package | Engine Licence. Free to use, not to copy, change or resell. See [engine/LICENSE](engine/LICENSE) |
| The SDK: the TypeScript in `packages/` (handler, adapters, command line, loader) | `packages/kingsauth/src`, `packages/kingsauth-enterprise/src` | Apache License 2.0. See `LICENSE` in each package |

Each published package carries both texts: `LICENSE` (Apache-2.0, for its code) and `LICENSE-ENGINE` (for the engine file inside it).

The engine licence text is a plain-language draft. It needs a lawyer's review before the first public release.
