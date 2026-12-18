/**
 * @title CLI Utils
 * @description CLI 相关的工具函数，用于减少代码重复
 */

import {
  createCommand,
  cwd,
  dirname,
  existsSync,
  exit,
  getEnv,
  getEnvAll,
  IS_BUN,
  IS_NODE,
  join,
  platform,
  writeStdoutSync,
} from "@dreamer/runtime-adapter";
import {
  DEFAULT_NETWORK,
  PROGRESS_BAR_CLEAR_LENGTH,
  PROGRESS_BAR_INTERVAL,
} from "../constants/index.ts";
import { $tr } from "../i18n.ts";
import type { CommandStatus, GlobalCache } from "../types/index.ts";
import { loadEnv } from "./env.ts";
import { parseJsrPackageFromUrl } from "./jsr.ts";
import { logger } from "./logger.ts";

/**
 * 获取项目根目录和 deno.json 路径
 * @returns 包含 projectRoot 和 denoJsonPath 的对象，如果未找到则返回 null
 */
export function getProjectConfig(): { projectRoot: string; denoJsonPath: string } | null {
  const projectRoot = findProjectRoot(cwd());
  if (!projectRoot) {
    logger.error($tr("foundry.utils.projectRootNotFoundDeno"));
    return null;
  }

  const denoJsonPath = join(projectRoot, "deno.json");
  if (!existsSync(denoJsonPath)) {
    logger.error($tr("foundry.utils.denoJsonNotFound", { path: denoJsonPath }));
    return null;
  }

  return { projectRoot, denoJsonPath };
}

/**
 * run 用的项目根。有 deno.json 就用它；只有 package.json 时也返回，交给 Bun 或 Node。
 */
export function getRunProject(): { projectRoot: string; denoJsonPath?: string } | null {
  const projectRoot = findProjectRoot(cwd());
  if (!projectRoot) return null;
  const denoJsonPath = join(projectRoot, "deno.json");
  if (existsSync(denoJsonPath)) return { projectRoot, denoJsonPath };
  if (existsSync(join(projectRoot, "package.json"))) return { projectRoot };
  return null;
}

/**
 * 查找项目根目录（包含 deno.json 或 package.json 的目录）
 * @param startDir - 起始目录，默认为当前工作目录
 * @returns 项目根目录，如果未找到则返回 null
 */
function findProjectRoot(startDir: string): string | null {
  let currentDir = startDir;
  const plat = platform();
  const root = plat === "windows" ? /^[A-Z]:\\$/ : /^\/$/;

  while (true) {
    // 同时检查 deno.json（Deno）和 package.json（Bun）
    const denoJsonPath = join(currentDir, "deno.json");
    const packageJsonPath = join(currentDir, "package.json");

    if (existsSync(denoJsonPath) || existsSync(packageJsonPath)) {
      return currentDir;
    }

    // 检查是否到达根目录
    const parentDir = dirname(currentDir);
    if (parentDir === currentDir || currentDir.match(root)) {
      break;
    }
    currentDir = parentDir;
  }

  return null;
}

/**
 * 获取脚本路径（deploy.ts 或 verify.ts）
 * 使用缓存机制，避免重复解析
 * @param scriptName - 脚本名称（"deploy" 或 "verify"）
 * @returns 脚本路径
 */
export function getScriptPath(scriptName: "deploy" | "verify"): string {
  const currentFileUrl = import.meta.url;

  // 使用全局缓存对象（如果存在）
  const globalCache =
    ((globalThis as { __foundryCache?: GlobalCache }).__foundryCache || {}) as GlobalCache;
  const cacheKey = `${scriptName}ScriptPath_${currentFileUrl}`;

  if (globalCache[cacheKey]) {
    return globalCache[cacheKey] as string;
  }

  let scriptPath: string;

  // 如果是从 JSR 包运行的，使用 JSR URL；否则使用文件路径
  if (currentFileUrl.startsWith("https://jsr.io/") || currentFileUrl.startsWith("jsr:")) {
    // 使用工具函数解析 JSR 包信息（不会请求网络）
    const packageInfo = parseJsrPackageFromUrl();
    if (packageInfo) {
      scriptPath = `jsr:${packageInfo.packageName}@${packageInfo.version}/${scriptName}`;
    } else {
      // 如果无法解析，尝试使用相对路径
      const currentDir = dirname(currentFileUrl.replace(/^file:\/\//, ""));
      scriptPath = join(currentDir, `${scriptName}.ts`);
    }
  } else {
    // 本地运行：本文件在 src/utils/，deploy.ts / verify.ts 在 src/
    const currentDir = dirname(currentFileUrl.replace(/^file:\/\//, ""));
    const srcDir = currentDir.endsWith("/utils") || currentDir.endsWith("\\utils")
      ? dirname(currentDir)
      : currentDir;
    scriptPath = join(srcDir, `${scriptName}.ts`);
  }

  // 缓存结果（基于当前文件 URL，因为它在运行时是固定的）
  globalCache[cacheKey] = scriptPath;
  (globalThis as { __foundryCache?: GlobalCache }).__foundryCache = globalCache;

  return scriptPath;
}

/**
 * 执行命令并实时输出流（通用函数）
 * 适用于任何 Command 对象（Deno.Command 或 runtime-adapter 的 createCommand 返回的对象）
 * @param child - 已 spawn 的子进程对象
 * @returns 执行结果，包含 stdout 和 stderr
 */
export async function executeCommandWithStream(
  child: {
    stdout: ReadableStream<Uint8Array> | null;
    stderr: ReadableStream<Uint8Array> | null;
    status: Promise<CommandStatus> | (() => Promise<CommandStatus>);
  },
): Promise<{ stdout: string; stderr: string; success: boolean }> {
  // 检查 stdout 和 stderr 是否存在
  if (!child.stdout || !child.stderr) {
    throw new Error("Command stdout or stderr is null");
  }

  // 收集输出的缓冲区
  const stdoutChunks: Uint8Array[] = [];
  const stderrChunks: Uint8Array[] = [];

  // 实时读取并输出 stdout
  const stdoutReader = child.stdout.getReader();
  const readStdout = async () => {
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await stdoutReader.read();
        if (done) break;

        stdoutChunks.push(value);
        // 实时输出到控制台（使用 runtime-adapter 的 writeStdoutSync 方法，兼容 Deno 和 Bun）
        const text = decoder.decode(value, { stream: true });
        writeStdoutSync(new TextEncoder().encode(text));
      }
    } catch (_error) {
      // 忽略读取错误
    } finally {
      stdoutReader.releaseLock();
    }
  };

  // 实时读取并输出 stderr
  const stderrReader = child.stderr.getReader();
  const readStderr = async () => {
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await stderrReader.read();
        if (done) break;

        stderrChunks.push(value);
        // 实时输出到控制台（使用 runtime-adapter 的 writeStdoutSync 方法，兼容 Deno 和 Bun）
        // 注意：runtime-adapter 没有提供 writeStderrSync，使用 writeStdoutSync 输出 stderr
        const text = decoder.decode(value, { stream: true });
        writeStdoutSync(new TextEncoder().encode(text));
      }
    } catch (_error) {
      // 忽略读取错误
    } finally {
      stderrReader.releaseLock();
    }
  };

  // 并行读取 stdout 和 stderr
  await Promise.all([readStdout(), readStderr()]);

  // 等待进程完成
  const statusResult = typeof child.status === "function"
    ? await child.status()
    : await child.status;

  // 合并所有输出块
  const decoder = new TextDecoder();

  // 计算总长度
  const stdoutTotalLength = stdoutChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const stderrTotalLength = stderrChunks.reduce((sum, chunk) => sum + chunk.length, 0);

  // 创建合并后的数组
  const mergedStdout = new Uint8Array(stdoutTotalLength);
  const mergedStderr = new Uint8Array(stderrTotalLength);

  // 复制数据到合并后的数组
  let stdoutOffset = 0;
  for (const chunk of stdoutChunks) {
    mergedStdout.set(chunk, stdoutOffset);
    stdoutOffset += chunk.length;
  }

  let stderrOffset = 0;
  for (const chunk of stderrChunks) {
    mergedStderr.set(chunk, stderrOffset);
    stderrOffset += chunk.length;
  }

  // 解码为文本
  const finalStdout = decoder.decode(mergedStdout);
  const finalStderr = decoder.decode(mergedStderr);

  // 处理 status 的 success 字段（兼容不同的返回类型）
  const success = statusResult.success ?? (statusResult.code === 0 || statusResult.code === null);

  return {
    stdout: finalStdout,
    stderr: finalStderr,
    success,
  };
}

/**
 * 检测项目应该使用的运行时
 * 根据项目配置文件判断：
 * - 有 deno.json → 使用 deno
 * - 只有 package.json（无 deno.json）→ 使用 bun
 * - 当前运行时是 Bun → 使用 bun
 * - 当前运行时是 Node → 使用 node（配合 tsx 加载器运行 TS 脚本）
 * @param projectRoot - 项目根目录
 * @param denoJsonPath - deno.json 路径（可选）
 * @returns "deno" | "bun" | "node"
 */
function detectProjectRuntime(
  projectRoot: string,
  denoJsonPath?: string,
): "deno" | "bun" | "node" {
  // 如果提供了 denoJsonPath 且文件存在，使用 deno
  if (denoJsonPath && existsSync(denoJsonPath)) {
    return "deno";
  }

  // 检查项目根目录是否有 deno.json
  const denoJson = join(projectRoot, "deno.json");
  if (existsSync(denoJson)) {
    return "deno";
  }

  // 检查是否有 package.json（Bun/Node 项目）
  const packageJson = join(projectRoot, "package.json");
  if (existsSync(packageJson)) {
    // 有 package.json 但没有 deno.json：按当前运行时选择
    // Node 项目用 node（+tsx），Bun 项目用 bun
    if (IS_NODE) {
      return "node";
    }
    return "bun";
  }

  // 如果当前运行时是 Bun，使用 bun
  if (IS_BUN) {
    return "bun";
  }

  // 如果当前运行时是 Node，使用 node
  if (IS_NODE) {
    return "node";
  }

  // 默认使用 deno
  return "deno";
}

/**
 * 执行子命令（兼容 Deno 和 Bun）
 * 实时输出日志，不等待命令完成
 * 使用 @dreamer/runtime-adapter 的 createCommand 实现跨运行时兼容
 * 根据项目类型自动选择运行时（deno.json → deno, package.json → bun）
 * @param scriptPath - 脚本路径
 * @param configPath - 配置文件路径（deno.json 或 package.json）
 * @param projectRoot - 项目根目录
 * @param args - 命令行参数
 * @param extraEnv - 额外的环境变量（会覆盖 getEnvAll() 的值）
 * @param stdio - `inherit` 时把终端交给子进程（脚本里的输入需要它）
 * @returns 执行结果，包含 stdout 和 stderr
 */
export async function executeCommand(
  scriptPath: string,
  denoJsonPath: string,
  projectRoot: string,
  args: string[],
  extraEnv?: Record<string, string>,
  stdio: "piped" | "inherit" = "piped",
): Promise<{ stdout: string; stderr: string; success: boolean }> {
  // 根据项目类型检测应该使用的运行时
  const runtime = detectProjectRuntime(projectRoot, denoJsonPath);

  // 构建命令参数（按运行时选择不同的启动方式）
  // - deno: deno run -A --config <deno.json> <script> [args]
  // - bun:  bun run <script> [args]
  // - node: node --import tsx <script> [args]（tsx 加载器在运行时转译 TS，等价于 deno/bun 的原生 TS 支持）
  let cmdArgs: string[];
  if (runtime === "deno") {
    cmdArgs = [
      "run",
      "-A",
      "--config",
      denoJsonPath,
      scriptPath,
      ...args,
    ];
  } else if (runtime === "bun") {
    cmdArgs = [
      "run",
      scriptPath,
      ...args,
    ];
  } else {
    // node：通过 --import tsx 注册加载器以支持直接执行 .ts 脚本
    cmdArgs = [
      "--import",
      "tsx",
      scriptPath,
      ...args,
    ];
  }

  return await spawnProject(runtime, cmdArgs, projectRoot, extraEnv, stdio);
}

/**
 * 在项目配置下执行一段代码，不写临时文件。
 * Deno 用 `deno eval --config`，Bun 用 `bun -e`，Node 用 `node --eval`。
 */
export async function executeInline(
  source: string,
  denoJsonPath: string,
  projectRoot: string,
  extraEnv?: Record<string, string>,
  stdio: "piped" | "inherit" = "piped",
): Promise<{ stdout: string; stderr: string; success: boolean }> {
  const runtime = detectProjectRuntime(projectRoot, denoJsonPath);
  const cmdArgs = runtime === "deno"
    ? ["eval", "--config", denoJsonPath, source]
    : runtime === "bun"
    ? ["-e", source]
    : ["--import", "tsx", "--input-type=module", "--eval", source];
  return await spawnProject(runtime, cmdArgs, projectRoot, extraEnv, stdio);
}

async function spawnProject(
  runtime: "deno" | "bun" | "node",
  cmdArgs: string[],
  projectRoot: string,
  extraEnv: Record<string, string> | undefined,
  stdio: "piped" | "inherit",
): Promise<{ stdout: string; stderr: string; success: boolean }> {
  const envVars: Record<string, string> = {
    ...(getEnvAll() ?? {}),
    ...(extraEnv ?? {}),
  };
  const cmd = createCommand(runtime, {
    args: cmdArgs,
    stdout: stdio === "inherit" ? "inherit" : "piped",
    stderr: stdio === "inherit" ? "inherit" : "piped",
    ...(stdio === "inherit" ? { stdin: "inherit" as const } : {}),
    cwd: projectRoot,
    env: envVars,
  });
  const child = cmd.spawn();
  if (stdio === "inherit") {
    const status = await child.status;
    return {
      stdout: "",
      stderr: "",
      success: status.success ?? (status.code === 0 || status.code === null),
    };
  }

  return await executeCommandWithStream(child);
}

/**
 * 获取 API Key（从命令行参数或环境变量）
 * @param apiKeyFromOption - 命令行参数中的 API Key
 * @returns API Key，如果未找到则返回 null
 */
export function getApiKey(apiKeyFromOption?: string): string | null {
  // 空字符串视为未提供，与 undefined 一致
  if (apiKeyFromOption === "") {
    return null;
  }
  // 如果命令行提供了 API Key，直接使用
  if (apiKeyFromOption) {
    return apiKeyFromOption;
  }

  // 尝试从环境变量读取
  try {
    const env = loadEnv();
    return env.ETH_API_KEY || getEnv("ETH_API_KEY") || null;
  } catch {
    // 如果加载 .env 失败，尝试直接从环境变量读取
    return getEnv("ETH_API_KEY") || null;
  }
}

/**
 * 加载网络配置（从环境变量、config/web3.json 或 .env 文件）
 * @param _network - 网络名称（可选，用于从 web3.json 加载特定网络配置，当前未使用）
 * @returns 网络配置
 */
export async function loadNetworkConfig(_network?: string): Promise<{
  rpcUrl: string;
  privateKey: string;
  address: string;
  chainId?: number;
}> {
  // 尝试从环境变量加载
  const rpcUrl = getEnv("RPC_URL");
  const privateKey = getEnv("PRIVATE_KEY");
  const address = getEnv("ADDRESS");
  const chainId = getEnv("CHAIN_ID") ? parseInt(getEnv("CHAIN_ID")!, 10) : undefined;

  if (rpcUrl && privateKey && address) {
    return {
      rpcUrl,
      privateKey,
      address,
      chainId,
    };
  }

  // 尝试从 config/web3.json 加载
  try {
    const { loadWeb3ConfigSync } = await import("./web3.ts");
    const web3Config = loadWeb3ConfigSync();
    if (web3Config && web3Config.accounts && web3Config.accounts.length > 0) {
      const account = web3Config.accounts[0];
      return {
        rpcUrl: web3Config.rpcUrl,
        privateKey: account.privateKey,
        address: account.address,
        chainId: web3Config.chainId,
      };
    }
  } catch (error) {
    logger.warn($tr("foundry.utils.configLoadWarn"), error);
  }

  try {
    const env = loadEnv();
    return {
      rpcUrl: env.RPC_URL || "",
      privateKey: env.PRIVATE_KEY || "",
      address: env.ADDRESS || "",
      chainId: env.CHAIN_ID ? parseInt(env.CHAIN_ID, 10) : undefined,
    };
  } catch {
    logger.error($tr("foundry.utils.networkConfigLoadFailed"));
    throw new Error($tr("foundry.utils.networkConfigLoadFailedThrow"));
  }
}

/**
 * 获取网络名称（从命令行参数或环境变量）
 * @param networkFromOption - 命令行参数中的网络名称
 * @param requireNetwork - 是否要求必须指定网络（默认 false，允许使用默认值）
 * @returns 网络名称，如果 requireNetwork 为 true 且未找到则返回 null
 */
export function getNetworkName(
  networkFromOption?: string,
  requireNetwork: boolean = false,
): string | null {
  // 如果命令行提供了网络名称，直接使用（空字符串视为无效）
  if (networkFromOption && networkFromOption.trim() !== "") {
    return networkFromOption;
  }

  // 尝试从环境变量读取
  let network: string | null = null;
  try {
    const env = loadEnv();
    network = env.WEB3_ENV || getEnv("WEB3_ENV") || null;
  } catch {
    // 如果加载 .env 失败，尝试直接从环境变量读取
    network = getEnv("WEB3_ENV") || null;
  }

  // 如果 requireNetwork 为 true 且未找到网络，返回 null
  if (requireNetwork && !network) {
    return null;
  }

  // 返回网络名称，未设置时已从环境变量读取；仍为空则使用默认网络常量
  return network || DEFAULT_NETWORK;
}

/**
 * 处理 Deno 命令执行结果
 * @param result - 执行结果
 * @param successMessage - 成功消息（可选）
 * @param streamed - 是否已实时流式输出过（为 true 时不再重复打印 stdout/stderr，避免重复）
 */
export function handleCommandResult(
  result: { stdout: string; stderr: string; success: boolean },
  successMessage?: string,
  streamed?: boolean,
): void {
  // 未流式输出时才打印 stdout（流式时子进程输出已实时显示，避免重复）
  if (!streamed && result.stdout) {
    console.log(result.stdout);
  }

  if (!result.success) {
    // 未流式输出时才打印 stderr（流式时已实时显示，避免重复）
    if (!streamed && result.stderr) {
      logger.error(result.stderr);
    }
    exit(1);
  }

  // 如果有成功消息，输出它
  if (successMessage) {
    logger.info("");
    logger.info(successMessage);
  }
}

/**
 * 创建通用的 loading 进度条
 * @param message 显示的消息文本，例如 "正在检查更新..."
 * @returns 进度条对象，包含 start 和 stop 方法
 */
export function createLoadingProgressBar(message: string): {
  start(): ReturnType<typeof setInterval>;
  stop(intervalId: ReturnType<typeof setInterval> | null): void;
} {
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let currentFrame = 0;
  let intervalId: ReturnType<typeof setInterval> | null = null;

  return {
    /**
     * 启动进度条
     * @returns intervalId，用于停止进度条
     */
    start(): ReturnType<typeof setInterval> {
      const update = () => {
        const frame = frames[currentFrame % frames.length];
        // 使用 runtime-adapter 的 writeStdoutSync 方法，兼容 Deno 和 Bun
        try {
          const text = `\r${frame} ${message}`;
          writeStdoutSync(new TextEncoder().encode(text));
        } catch {
          // 如果写入失败，忽略错误
        }
        currentFrame++;
      };

      // 立即显示第一帧
      update();

      // 每 100ms 更新一次
      intervalId = setInterval(update, PROGRESS_BAR_INTERVAL);

      return intervalId;
    },
    /**
     * 停止进度条并清除显示
     * @param intervalId 由 start() 返回的 intervalId
     */
    stop(intervalId: ReturnType<typeof setInterval> | null) {
      if (intervalId !== null) {
        clearInterval(intervalId);
      }
      // 清除进度条，回到行首并清除整行
      try {
        const clearLine = "\r" + " ".repeat(PROGRESS_BAR_CLEAR_LENGTH) + "\r";
        writeStdoutSync(new TextEncoder().encode(clearLine));
      } catch {
        // 如果写入失败，忽略错误
      }
    },
  };
}

/**
 * 进度条高阶函数，包装异步操作并自动管理进度条的启停
 * @param message 显示的消息文本，例如 "正在部署中..."
 * @param fn 要执行的异步函数
 * @returns 异步函数的返回值
 *
 * @example
 * ```typescript
 * const result = await withProgressBar("正在部署中...", async () => {
 *   // 执行部署逻辑
 *   return deployResult;
 * });
 * ```
 */
export async function withProgressBar<T>(
  message: string,
  fn: () => Promise<T>,
): Promise<T> {
  const progressBar = createLoadingProgressBar(message);
  const progressInterval = progressBar.start();
  try {
    return await fn();
  } finally {
    progressBar.stop(progressInterval);
  }
}
