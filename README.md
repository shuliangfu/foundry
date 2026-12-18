# @dreamer/foundry

> A Foundry smart contract deployment and verification toolkit for Deno, Bun, and Node.js 22+, with
> project init and automated deployment.

[![JSR](https://jsr.io/badges/@dreamer/foundry)](https://jsr.io/@dreamer/foundry)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](./LICENSE)
[![Tests](https://img.shields.io/badge/tests-253%20passed-brightgreen)](./docs/en-US/TEST_REPORT.md)
[![Coverage](https://img.shields.io/badge/coverage-80--85%25-green)](./docs/en-US/TEST_REPORT.md)

**中文文档**: [docs/zh-CN/README.md](./docs/zh-CN/README.md) · **Changelog**:
[EN](./docs/en-US/CHANGELOG.md) | [中文](./docs/zh-CN/CHANGELOG.md)

---

## Features

`@dreamer/foundry` is a modern deployment and verification library for Foundry projects. It provides
project initialization, automated deployment, contract verification, and **full support for both
Deno and Bun**.

---

## Installation

### Global CLI

Install once, then use the `foundry` command anywhere:

```bash
# Install global CLI with Deno (recommended)
deno run -A jsr:@dreamer/foundry/setup

# Usage
foundry init [project-name]
foundry deploy --network testnet
foundry verify --network testnet -c <ContractName> --api-key YOUR_API_KEY
foundry run scripts/test.ts --network local
foundry test --network local
```

> **Why install with Deno?**
>
> - Deno can run `jsr:` URLs directly without a local install.
> - Bun does not run remote URLs directly, and JSR’s npm layer doesn’t support global install.
> - Install Deno if needed: `curl -fsSL https://deno.land/install.sh | sh`
>
> **Runtime detection**:
>
> - The global CLI runs with Deno.
> - For `foundry deploy` / `verify` / `run` / `test`, the CLI detects the project:
>   - `deno.json` present → uses `deno run` / `deno test`
>   - Only `package.json` → uses `bun run` / `bun test` (Bun) or `node --import tsx` / `node --test`
>     (Node.js 22+)
> - **Node.js**: Global CLI self-install/upgrade (`foundry setup` / `foundry upgrade`) is not
>   supported on Node (no equivalent to `deno install --global`). Install the global CLI via Deno or
>   Bun, or use `npx` to run foundry on demand.

**Uninstall**:

```bash
deno run -A jsr:@dreamer/foundry/setup --uninstall
# or
foundry uninstall
```

### As a dependency

**Deno**:

```bash
deno add jsr:@dreamer/foundry
```

**Bun**:

```bash
bunx jsr add @dreamer/foundry
```

**Node.js 22+**:

```bash
npx jsr add @dreamer/foundry
```

Then import:

```typescript
import { deploy, verify, Web3 } from "@dreamer/foundry";
```

---

## Environment support

| Environment | Version | Status                                  |
| ----------- | ------- | --------------------------------------- |
| **Deno**    | 2.9.0+  | ✅                                      |
| **Bun**     | 1.3.0+  | ✅ (via @dreamer/runtime-adapter)       |
| **Node.js** | 22.0+   | ✅ (via tsx + @dreamer/runtime-adapter) |
| **Server**  | -       | ✅ (Deno/Bun/Node)                      |

---

## Highlights

- **Core**: Auto discovery and run of deploy scripts; Etherscan/BSCScan verification; project init;
  Foundry CLI detection and install.
- **Utilities**: Logging, env loading/validation, contract loading, Web3 client (read/write,
  balance, events), Anvil time control, address validation/formatting, unit conversion, hashing, hex
  conversion.
- **Cross-runtime**: @dreamer/runtime-adapter for Deno/Bun/Node.js 22+; unified API and behavior.
- **Init**: Directory layout, config and template generation, sample contract and scripts.

---

## Quick start

### CLI commands

After installation: `foundry init`, `foundry deploy`, `foundry verify`, `foundry upgrade`,
`foundry uninstall`.

#### `foundry init`

Initialize a Foundry project in the current or given directory.

```bash
foundry init
foundry init /path/to/project
```

#### `foundry deploy`

Run scripts in `deploy/` in order. Contract names match the script naming (e.g.
`deploy/1-MyToken.ts` → `MyToken`).

```bash
foundry deploy --network testnet
foundry deploy --chain bsc --network testnet
foundry deploy --network testnet -c <MyToken>
foundry deploy --network testnet -c <Name1> <Name2> --force
foundry deploy --network testnet --verify --api-key YOUR_API_KEY
foundry deploy --network testnet --confirmations 3
```

| Option            | Short | Description                                                |
| ----------------- | ----- | ---------------------------------------------------------- |
| `--network`       | `-n`  | `local` \| `testnet` \| `mainnet` (or from `WEB3_ENV`)     |
| `--chain`         | -     | Chain name (default: `defaultChain` in `config/web3.json`) |
| `--contract`      | `-c`  | One or more contract names                                 |
| `--force`         | `-f`  | Force redeploy                                             |
| `--verify`        | -     | Verify on block explorer after deploy                      |
| `--api-key`       | -     | Explorer API key (or `ETH_API_KEY`)                        |
| `--confirmations` | -     | Block confirmations (else web3.json; local=0, others=2)    |

#### `foundry verify`

Verify contract source on the block explorer.

```bash
foundry verify --network testnet -c <ContractName>
foundry verify --network testnet -c <Name1> <Name2> --api-key YOUR_API_KEY
foundry verify --network testnet -c <Name> --address 0x... --api-key YOUR_API_KEY
```

| Option                     | Short | Required | Description                        |
| -------------------------- | ----- | -------- | ---------------------------------- |
| `--network`                | `-n`  | No       | From `WEB3_ENV` if omitted         |
| `--chain`                  | -     | No       | From `defaultChain` if omitted     |
| `--contract`               | `-c`  | **Yes**  | Contract name(s)                   |
| `--address`                | `-a`  | No       | Contract address (single contract) |
| `--api-key`                | -     | No       | Or `ETH_API_KEY`                   |
| `--rpc-url` / `--chain-id` | -     | No       | Override config                    |

#### `foundry run`

Run a script that exports `run(runtime)` with the current project's config: `deno run --config` when
`deno.json` is present, otherwise Bun or Node. The runtime carries the network selected by `-n`:
RPC, chain id, accounts, and `web3(name)` loaded from `config/web3.json`. Do not read those from the
environment inside the script.

```bash
foundry run scripts/init-contract.ts -n local
foundry run scripts/xxx.ts 100 200
foundry run scripts/xxx.ts --fee 3 -t 0xAddress
foundry run scripts/add-liquidity.ts -n testnet --chain bsc --broadcast
```

```typescript
import type { Runtime } from "@dreamer/foundry";

export async function run(runtime: Runtime): Promise<void> {
  const gold = runtime.web3("Gold"); // same method as runtime.loadContract("Gold")
  const fee = runtime.args.fee ?? runtime.args[0];
  const token = runtime.args.t;
  runtime.cmd.table([{ token: token ?? runtime.address, fee: fee ?? "" }]);
  if (runtime.broadcast) {
    await gold.call("setMinter", [runtime.web3("Vault").address]);
  }
}
```

`args` is both an array and an object. Flag names are whatever the script author wrote.
`foundry run scripts/xxx.ts 100 200` reads `args[0]` and `args[1]`.
`foundry run scripts/xxx.ts --fee 3 -t 0xAddress` reads `args.fee` and `args.t`. A short flag is not
copied onto another name. `--broadcast`, `--prepare`, and `--revoke` are foundry mode switches and
do not consume the next argument. `-n` / `--network` / `--chain` stay on the foundry command.

`runtime.cmd` exposes the `@dreamer/console` prompts and table: `prompt`, `input`, `confirm`,
`select`, `multiSelect`, `pause`, `interactiveMenu`, `interactiveMultiMenu`,
`interactiveMenuSearch`, and `table`.

Other members: `network`, `chain`, `chainId`, `rpcUrl`, `wssUrl`, `address`, `accounts`, `args`,
`web3(name)`, `loadContract(name)`, `cmd`, `signer()`, `signers()`, `broadcast`, `prepare`,
`hasFlag`, `positionals`, `option`, `toWei`, `now`, `parseAddress`, `confirm`, `logger`.
`runtime.web3()` and `runtime.loadContract()` are the same method. `runtime.signer()` includes the
private key. Do not log it. Scripts that do not export `run` still run in a child process with
`WEB3_ENV` set.

#### `foundry test`

Run tests (Deno or Bun detected from project).

```bash
foundry test
foundry test --network local --filter "deploy" --watch
foundry test --coverage   # Deno only
```

#### `foundry upgrade` / `foundry uninstall`

Upgrade the global CLI or uninstall it.

---

## Usage examples

### Tools and Web3

```typescript
import { loadContract, loadEnv, logger, Web3 } from "@dreamer/foundry/utils";

logger.info("Deploying...");
const env = await loadEnv();
const contract = loadContract("MyContract", "testnet");

const web3 = new Web3("MyContract", {
  rpcUrl: "https://rpc.example.com",
  chainId: 97,
  privateKey: "0x...",
  address: "0x...",
});
const balance = await web3.read("balanceOf", ["0x..."]);
```

### Anvil time (local)

```typescript
import { advanceTime, getAnvilTimestamp, syncAnvilTime } from "@dreamer/foundry/utils";

const ts = await getAnvilTimestamp();
await syncAnvilTime();
await advanceTime(1); // 1 day
```

### Deploy script

Scripts in `deploy/` export `deploy(deployer)`:

```typescript
// deploy/1-mytoken.ts
import type { Deployer } from "@dreamer/foundry";
import { logger } from "@dreamer/foundry";

export async function deploy(deployer: Deployer) {
  const args = ["MyToken", "MTK", "18", "1000000"];
  const myToken = await deployer.deploy("MyToken", args);
  logger.info(`MyToken deployed at: ${myToken.address}`);
}
```

Run: `foundry deploy --network local` or call `deploy({ network, config, ... })` in code.

---

## Supported networks

Verification is supported on 11 chains (testnet + mainnet): BSC, Ethereum, Polygon, Arbitrum, Base,
Optimism, Avalanche, Linea, Scroll, Mantle, Blast. Deployment works on any EVM chain with correct
RPC and chainId.

See [docs/zh-CN/README.md](./docs/zh-CN/README.md) for full chain table and config format.

---

## Test report

261 of 264 tests pass (~98.9%), coverage ~80–85%. Full report:

- **English**: [docs/en-US/TEST_REPORT.md](./docs/en-US/TEST_REPORT.md)
- **中文**: [docs/zh-CN/TEST_REPORT.md](./docs/zh-CN/TEST_REPORT.md)

---

## Notes

- Configure `config/web3.json` after `init` (`defaultChain`, per-chain networks and accounts).
- Deploy confirmations can be set per chain and network in `config/web3.json`
  (`network.<chain>.<network>.confirmations`). Precedence: explicit `--confirmations` > the current
  chain/network `confirmations` > built-in default (0 for local, 2 for other networks).

**config/web3.json**

```json
{
  "defaultChain": "bsc",
  "network": {
    "bsc": {
      "local": {
        "chainId": 31337,
        "rpcUrl": "http://127.0.0.1:8545",
        "wssUrl": "ws://127.0.0.1:8545",
        "confirmations": 0,
        "accounts": [
          {
            "address": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
            "privateKey": "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
          }
        ]
      },
      "testnet": {
        "chainId": 97,
        "rpcUrl": "https://bsc-testnet.nodereal.io/v1/your-api-key",
        "wssUrl": "wss://bsc-testnet.nodereal.io/ws/v1/your-api-key",
        "confirmations": 2,
        "accounts": [
          {
            "address": "your-testnet-address-here",
            "privateKey": "your-testnet-private-key-here"
          }
        ]
      },
      "mainnet": {
        "chainId": 56,
        "rpcUrl": "https://go.getblock.io/your-api-key",
        "wssUrl": "wss://go.getblock.io/your-api-key",
        "confirmations": 2,
        "accounts": [
          {
            "address": "your-mainnet-address-here",
            "privateKey": "your-mainnet-private-key-here"
          }
        ]
      }
    }
  }
}
```

- `confirmations` (optional): block confirmations to wait after a deploy, configured per chain and
  network. With `"confirmations": 0` under `network.bsc.local`, `foundry deploy --network local` no
  longer needs `--confirmations 0`.
- ABI files are written to `build/abi/<chain>/<network>/` (e.g. `build/abi/bsc/testnet/`).
- Use `.env` for `WEB3_ENV`, `ETH_API_KEY`; never hardcode keys.
- Deploy scripts live in `deploy/` (not `script/`).
- Errors use `ConfigurationError`, `NetworkError`, etc.
- Deno/Bun compatibility via @dreamer/runtime-adapter.
- Foundry is auto-detected; CLI can prompt to install.

---

## Changelog

**v1.11.0** (2026-12-18)

- **Added**: `foundry run` calls an exported `run(runtime)`. The runtime loads the selected network
  from `config/web3.json`. `web3(name)` and `loadContract(name)` are the same method. `args` is both
  a positional array and a named object. `runtime.cmd` exposes `prompt`, `input`, `confirm`,
  `select`, `multiSelect`, `pause`, `interactiveMenu`, `interactiveMultiMenu`,
  `interactiveMenuSearch`, and `table`. Scripts that do not export `run` still run in a child
  process.

Full history: [docs/en-US/CHANGELOG.md](./docs/en-US/CHANGELOG.md) |
[docs/zh-CN/CHANGELOG.md](./docs/zh-CN/CHANGELOG.md)

---

## License

Apache-2.0 — see [LICENSE](./LICENSE).
