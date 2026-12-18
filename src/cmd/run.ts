/**
 * run 命令：执行用户脚本。
 *
 * 脚本导出 `run(runtime)` 时，用当前项目的配置启动子进程再调用它：
 * 有 deno.json 就 `deno run --config`，否则用 Bun 或 Node。
 * 没有这个导出的旧脚本仍按原来的子进程方式执行。
 */

import {
  confirm as consoleConfirm,
  input,
  interactiveMenu,
  interactiveMenuSearch,
  interactiveMultiMenu,
  multiSelect,
  pause,
  prompt,
  select,
  table,
} from "@dreamer/console";
import type { Logger } from "@dreamer/logger";
import {
  existsSync,
  exit,
  getEnv,
  isAbsolute,
  join,
  readTextFileSync,
  removeSync,
  resolve,
  setEnv,
  writeTextFileSync,
} from "@dreamer/runtime-adapter";
import { DEFAULT_NETWORK } from "../constants/index.ts";
import { $tr } from "../i18n.ts";
import { executeCommand, getNetworkName, getRunProject } from "../utils/cli-utils.ts";
import { loadEnv } from "../utils/env.ts";
import { logger } from "../utils/logger.ts";
import { getAnvilTimestamp } from "../utils/time.ts";
import {
  createWeb3,
  isAddress,
  loadWeb3ConfigSync,
  resolveChainName,
  toChecksumAddress,
  toWei as toWeiValue,
  type Web3,
  type Web3Options,
} from "../utils/web3.ts";
import { confirm as confirmPrompt } from "./common.ts";

/** run 命令的选项 */
export interface RunCliOptions {
  network?: string;
  chain?: string;
  "dry-run"?: boolean;
}

/** config/web3.json 里的一个账户。不要把 privateKey 打进日志。 */
export interface RuntimeAccount {
  address: string;
  privateKey: string;
}

/**
 * 脚本参数。自身就是位置参数数组，同时按开发者写的名字挂属性。
 * 名字不固定。`foundry run scripts/xxx.ts 100 200` 读 `args[0]`、`args[1]`。
 * `foundry run scripts/xxx.ts --fee 3 -t 0xabc` 读 `args.fee`、`args.t`。
 * `--fee` 不会自动写到别的名字上，`-t` 也只写 `args.t`。
 */
export interface ScriptArgs extends Array<string> {
  /** 与 args 自身是同一个数组。 */
  _: string[];
  /**
   * 开发者写的参数名。`--fee 3` 是字符串，单独的 `--dry` 是 true。
   * 名字不在这里列举。
   */
  // deno-lint-ignore no-explicit-any
  [name: string]: any;
}

/** 终端输入、选择和表格。方法与 @dreamer/console 相同。 */
export interface RuntimeCmd {
  prompt: typeof prompt;
  input: typeof input;
  confirm: typeof consoleConfirm;
  select: typeof select;
  multiSelect: typeof multiSelect;
  pause: typeof pause;
  interactiveMenu: typeof interactiveMenu;
  interactiveMultiMenu: typeof interactiveMultiMenu;
  interactiveMenuSearch: typeof interactiveMenuSearch;
  table: typeof table;
}

const runtimeCmd: RuntimeCmd = {
  prompt,
  input,
  confirm: consoleConfirm,
  select,
  multiSelect,
  pause,
  interactiveMenu,
  interactiveMultiMenu,
  interactiveMenuSearch,
  table,
};

/**
 * foundry run 传给脚本的运行时。
 * 网络、RPC、账户和合约地址都来自 config/web3.json，脚本不要再读环境变量。
 */
export interface Runtime {
  /** foundry run -n 选中的网络：local、testnet 或 mainnet。 */
  network: string;
  /** --chain，或 config/web3.json 的 defaultChain。 */
  chain: string;
  chainId: number;
  rpcUrl: string;
  wssUrl: string;
  /** 当前网络的账户地址。accounts[0] 是默认签名账户。 */
  accounts: string[];
  /** 默认签名账户地址。 */
  address: string;
  /**
   * 传给脚本的参数。位置参数用 args[0]、args[1]。
   * 命名参数用开发者自己写的名字，例如 `--fee 3` 读 args.fee，`-t 0x` 读 args.t。
   */
  args: ScriptArgs;
  /** 参数里有 --broadcast。 */
  broadcast: boolean;
  /** 参数里有 --prepare。 */
  prepare: boolean;
  logger: Logger;
  /** 终端输入、选择和表格。 */
  cmd: RuntimeCmd;
  /**
   * 绑定合约并使用当前网络的账户。与 loadContract() 是同一个方法。
   * 不传合约名时只连上链，不读 ABI。
   */
  web3: (contractName?: string, options?: Web3Options) => Web3;
  /** 与 web3() 是同一个方法。 */
  loadContract: (contractName?: string, options?: Web3Options) => Web3;
  /** 默认签名账户。不要打印 privateKey。 */
  signer: () => RuntimeAccount;
  /** 当前网络 accounts 里的全部账户。不要打印 privateKey。 */
  signers: () => RuntimeAccount[];
  /** `--broadcast` 写成 hasFlag("broadcast")。 */
  hasFlag: (name: string) => boolean;
  /** 不以 -- 开头、也不是某个选项的值的参数。 */
  positionals: () => string[];
  /** `--name value` 或 `--name=value`。 */
  option: (name: string) => string | undefined;
  /** 人类可读数量转成 wei 字符串。单位默认 ether（18 位）。 */
  toWei: (value: string | number, unit?: string) => string;
  /** 最新区块时间（秒）。链上读不到时用本机时间。 */
  now: () => Promise<bigint>;
  /** 校验地址并返回 checksum。allowZero 为真时允许零地址。 */
  parseAddress: (value: string, name?: string, allowZero?: boolean) => string;
  /** 终端里等用户输入 yes 或 y。 */
  confirm: (message: string) => Promise<boolean>;
}

export interface RuntimeConfig {
  network: string;
  chain: string;
  chainId: number;
  rpcUrl: string;
  wssUrl: string;
  accounts: Array<{ address: string; privateKey: string }>;
}

/**
 * foundry run 自己的模式开关，不带值，也不吃掉下一个参数。
 * 脚本自己的参数名不在这里，写什么就落到 args 的什么名字上。
 */
const BOOLEAN_FLAGS = new Set(["broadcast", "prepare", "revoke"]);

/** foundry run 自己消化的选项，其余都交给脚本。 */
const RUN_LONG = new Set(["network", "chain", "help", "version", "dry-run"]);
const RUN_SHORT_VALUE = new Set(["n"]);
const RUN_SHORT_FLAG = new Set(["h", "v"]);

function flagBody(name: string): string {
  return name.trim().replace(/^--/, "");
}

function assignArg(
  named: Record<string, string | boolean>,
  key: string,
  value: string | boolean,
): void {
  if (!key || key === "_" || key === "length") return;
  named[key] = value;
}

/**
 * 把脚本参数收成数组兼对象。
 * `100 200` 在 args[0]、args[1]。`--fee 3` 只写 args.fee，`-t 0x` 只写 args.t。
 */
export function parseScriptArgs(argv: string[]): ScriptArgs {
  const positionals: string[] = [];
  const named: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--") continue;
    if (arg.startsWith("--")) {
      const body = arg.slice(2);
      if (!body) continue;
      const eq = body.indexOf("=");
      const name = eq >= 0 ? body.slice(0, eq) : body;
      if (!name) continue;
      if (BOOLEAN_FLAGS.has(name)) {
        const raw = eq >= 0 ? body.slice(eq + 1).toLowerCase() : "true";
        assignArg(named, name, raw !== "false" && raw !== "0" && raw !== "no");
        continue;
      }
      if (eq >= 0) {
        assignArg(named, name, body.slice(eq + 1));
        continue;
      }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("-")) {
        assignArg(named, name, next);
        i++;
      } else {
        assignArg(named, name, true);
      }
      continue;
    }
    if (arg.startsWith("-") && arg.length === 2) {
      const short = arg.slice(1);
      if (BOOLEAN_FLAGS.has(short)) {
        assignArg(named, short, true);
        continue;
      }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("-")) {
        assignArg(named, short, next);
        i++;
      } else {
        assignArg(named, short, true);
      }
      continue;
    }
    positionals.push(arg);
  }
  const args = [...positionals] as ScriptArgs;
  for (const [key, value] of Object.entries(named)) {
    (args as unknown as Record<string, string | boolean>)[key] = value;
  }
  args._ = args;
  return args;
}

/** 不加 --dry-run 就带上 --broadcast，脚本会真正上链。 */
export function applyRunMode(scriptArgs: string[], dryRun: boolean): string[] {
  const rest = scriptArgs.filter((arg) => arg !== "--broadcast" && !arg.startsWith("--broadcast="));
  if (!dryRun) rest.push("--broadcast");
  return rest;
}

/**
 * `foundry run` 留下 -n/--network、--chain 和 --dry-run。
 * 其余参数原样交给脚本，这样可以直接写 `--amount 200`，不必再加一层 `--`。
 */
export function forwardRunScriptArgs(argv: string[]): string[] {
  if (argv[0] !== "run") return argv;
  const kept: string[] = ["run"];
  const script: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--") {
      script.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const body = arg.slice(2);
      const eq = body.indexOf("=");
      const name = eq >= 0 ? body.slice(0, eq) : body;
      if (RUN_LONG.has(name)) {
        kept.push(arg);
        if (eq < 0 && (name === "network" || name === "chain")) {
          const next = argv[i + 1];
          if (next !== undefined && !next.startsWith("-")) {
            i++;
            kept.push(next);
          }
        }
      } else {
        script.push(arg);
      }
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1) {
      const name = arg.slice(1);
      if (RUN_SHORT_VALUE.has(name)) {
        kept.push(arg);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          i++;
          kept.push(next);
        }
      } else if (RUN_SHORT_FLAG.has(name)) {
        kept.push(arg);
      } else {
        script.push(arg);
      }
      continue;
    }
    script.push(arg);
  }
  if (script.length === 0) return kept;
  return [...kept, "--", ...script];
}

function normalizeKey(privateKey: string): string {
  const trimmed = privateKey.trim();
  if (!trimmed) return "";
  return trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
}

/**
 * 用已经加载好的网络配置组装 runtime。
 * 调用方要先把 WEB3_ENV / WEB3_CHAIN 设好，web3() 才能读到同一份配置。
 */
export function createRuntime(config: RuntimeConfig, args: string[] = []): Runtime {
  if (!config.accounts.length) {
    throw new Error($tr("foundry.run.configNotFound"));
  }
  const parsed = parseScriptArgs(args);
  const stored = config.accounts.map((account) => ({
    address: toChecksumAddress(account.address),
    privateKey: normalizeKey(account.privateKey),
  }));
  const network = config.network;
  const chain = config.chain;

  const bindNetwork = (): void => {
    setEnv("WEB3_ENV", network);
    if (chain) setEnv("WEB3_CHAIN", chain);
  };

  const openWeb3 = (contractName?: string, options?: Web3Options): Web3 => {
    bindNetwork();
    return createWeb3(contractName, options);
  };

  const runtime: Runtime = {
    network,
    chain,
    chainId: config.chainId,
    rpcUrl: config.rpcUrl,
    wssUrl: config.wssUrl,
    accounts: stored.map((account) => account.address),
    address: stored[0].address,
    args: parsed,
    broadcast: parsed.broadcast === true,
    prepare: parsed.prepare === true,
    logger,
    cmd: runtimeCmd,
    web3: openWeb3,
    loadContract: openWeb3,
    signer: (): RuntimeAccount => stored[0],
    signers: (): RuntimeAccount[] => stored.map((account) => ({ ...account })),
    hasFlag: (name: string): boolean => {
      const value = (parsed as unknown as Record<string, unknown>)[flagBody(name)];
      return value !== undefined && value !== false;
    },
    positionals: (): string[] => [...parsed],
    option: (name: string): string | undefined => {
      const value = (parsed as unknown as Record<string, unknown>)[flagBody(name)];
      return typeof value === "string" ? value : undefined;
    },
    toWei: (value: string | number, unit = "ether"): string => toWeiValue(value, unit),
    now: async (): Promise<bigint> => {
      bindNetwork();
      const chainNow = await getAnvilTimestamp();
      return chainNow ?? BigInt(Math.floor(Date.now() / 1000));
    },
    parseAddress: (value: string, name = "address", allowZero = false): string => {
      if (!isAddress(value)) throw new Error(`${name} 不是有效地址`);
      const checksum = toChecksumAddress(value);
      if (!allowZero && checksum.toLowerCase() === "0x0000000000000000000000000000000000000000") {
        throw new Error(`${name} 不能为零地址`);
      }
      return checksum;
    },
    confirm: (message: string): Promise<boolean> => confirmPrompt(message),
  };
  return runtime;
}

/**
 * 脚本是否导出 run。注释里的同名文字不算。
 * 用来决定直接调用 run(runtime)，还是按旧方式启动脚本。
 */
export function scriptExportsRun(source: string): boolean {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  return /export\s+(?:async\s+)?function\s+run\s*\(/.test(stripped) ||
    /export\s+(?:const|let)\s+run\b/.test(stripped) ||
    /export\s*\{[^}]*\brun\b[^}]*\}/.test(stripped);
}

/**
 * 在项目配置下调用导出的 run(runtime)。
 * 加载器必须放在项目里再启动，这样 Deno 用项目的 deno.json，Bun / Node 用项目自己的依赖。
 * 不能在 foundry 包内部 import 用户脚本，否则 Deno 会按这个包的依赖表检查裸导入。
 */
async function runExportedScript(
  projectRoot: string,
  denoJsonPath: string | undefined,
  scriptPath: string,
  network: string,
  chain: string,
  scriptArgs: string[],
): Promise<boolean> {
  const loaderPath = join(projectRoot, `.foundry-run-${Date.now()}.mjs`);
  const payload = {
    scriptPath,
    projectRoot,
    network,
    chain,
    args: scriptArgs,
    failedPrefix: $tr("foundry.run.scriptFailedMsg"),
    noRun: $tr("foundry.run.noRunFunction", { script: scriptPath }),
    configMissing: $tr("foundry.run.configNotFound"),
  };
  writeTextFileSync(
    loaderPath,
    `import { pathToFileURL } from "node:url";
import { createRuntime, loadWeb3ConfigSync, logger } from "@dreamer/foundry";
const payload = ${JSON.stringify(payload)};
function stop(code) {
  const g = globalThis;
  if (g.Deno && typeof g.Deno.exit === "function") g.Deno.exit(code);
  if (g.process && typeof g.process.exit === "function") g.process.exit(code);
  throw new Error(String(code));
}
try {
  const loaded = loadWeb3ConfigSync(payload.projectRoot, {
    network: payload.network,
    chain: payload.chain || undefined,
  });
  if (!loaded?.accounts?.length || !loaded.rpcUrl) throw new Error(payload.configMissing);
  const runtime = createRuntime({
    network: payload.network,
    chain: payload.chain || loaded.chain || "",
    chainId: loaded.chainId,
    rpcUrl: loaded.rpcUrl,
    wssUrl: loaded.wssUrl,
    accounts: loaded.accounts,
  }, payload.args);
  const script = await import(pathToFileURL(payload.scriptPath).href);
  if (typeof script.run !== "function") throw new Error(payload.noRun);
  await script.run(runtime);
} catch (error) {
  logger.error(payload.failedPrefix, error instanceof Error ? error.message : String(error));
  stop(1);
}
`,
  );
  try {
    const result = await executeCommand(
      loaderPath,
      denoJsonPath ?? "",
      projectRoot,
      [],
      { WEB3_ENV: network, ...(chain ? { WEB3_CHAIN: chain } : {}) },
      "inherit",
    );
    return result.success;
  } finally {
    try {
      removeSync(loaderPath);
    } catch {
      // 加载器已经不在
    }
  }
}

function assertScriptInsideProject(projectRoot: string, fullScriptPath: string): void {
  const normalizedRoot = resolve(projectRoot);
  const normalizedFull = resolve(fullScriptPath);
  const underRoot = normalizedFull === normalizedRoot ||
    (normalizedFull.length > normalizedRoot.length &&
      (normalizedFull[normalizedRoot.length] === "/" ||
        normalizedFull[normalizedRoot.length] === "\\"));
  if (!underRoot) {
    logger.error($tr("foundry.run.scriptOutsideProject", { path: fullScriptPath }));
    exit(1);
  }
}

/**
 * 执行 run 命令逻辑
 * @param args 位置参数，args[0] 为脚本路径
 */
export async function runRunCli(args: string[], options: RunCliOptions): Promise<void> {
  loadEnv();

  const scriptPath = args[0];
  if (!scriptPath) {
    logger.error($tr("foundry.run.scriptRequired"));
    logger.error($tr("foundry.run.runUsage"));
    logger.error($tr("foundry.run.runExample"));
    exit(1);
  }

  const projectConfig = getRunProject();
  if (!projectConfig) {
    logger.error($tr("foundry.run.projectRootNotFound"));
    exit(1);
  }
  const { projectRoot, denoJsonPath } = projectConfig;

  const fullScriptPath = isAbsolute(scriptPath) ? scriptPath : resolve(projectRoot, scriptPath);
  if (!existsSync(fullScriptPath)) {
    logger.error($tr("foundry.run.scriptNotExist", { path: fullScriptPath }));
    exit(1);
  }
  assertScriptInsideProject(projectRoot, fullScriptPath);

  const network = getNetworkName(options.network, false);
  const finalNetwork = network ?? getEnv("WEB3_ENV") ?? DEFAULT_NETWORK;
  setEnv("WEB3_ENV", finalNetwork);
  const chain = resolveChainName(options.chain);
  if (chain) setEnv("WEB3_CHAIN", chain);

  logger.info($tr("foundry.run.networkLabel", { network: finalNetwork }));
  logger.info($tr("foundry.run.runScript", { script: scriptPath }));
  logger.info($tr("foundry.verify.sectionStart"));

  const scriptArgs = applyRunMode(args.slice(1), options["dry-run"] === true);
  const source = readTextFileSync(fullScriptPath);

  try {
    if (scriptExportsRun(source)) {
      const loaded = loadWeb3ConfigSync(projectRoot, {
        chain: chain ?? undefined,
        network: finalNetwork,
      });
      if (!loaded?.accounts?.length || !loaded.rpcUrl) {
        logger.error($tr("foundry.run.configNotFound"));
        exit(1);
      }
      const runtime = createRuntime({
        network: finalNetwork,
        chain: chain ?? loaded.chain ?? "",
        chainId: loaded.chainId,
        rpcUrl: loaded.rpcUrl,
        wssUrl: loaded.wssUrl,
        accounts: loaded.accounts,
      }, scriptArgs);
      logger.info($tr("foundry.run.signerLabel", { address: runtime.address }));
      if (runtime.chain) {
        logger.info($tr("foundry.run.chainLabel", {
          chain: runtime.chain,
          chainId: String(runtime.chainId),
        }));
      }
      const ok = await runExportedScript(
        projectRoot,
        denoJsonPath,
        fullScriptPath,
        finalNetwork,
        chain ?? "",
        scriptArgs,
      );
      if (!ok) exit(1);
    } else {
      const extraEnv: Record<string, string> = { WEB3_ENV: finalNetwork };
      if (chain) extraEnv.WEB3_CHAIN = chain;
      const result = await executeCommand(
        fullScriptPath,
        denoJsonPath ?? "",
        projectRoot,
        scriptArgs,
        extraEnv,
      );
      if (!result.success) {
        logger.error($tr("foundry.run.scriptFailed"));
        exit(1);
      }
    }
    logger.info("");
    logger.info($tr("foundry.verify.sectionStart"));
    logger.info($tr("foundry.run.scriptDone"));
    logger.info("");
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.error($tr("foundry.run.scriptFailedMsg"), msg);
    exit(1);
  }
}
