/**
 * 运行时工具：处理 Deno 2.9 的依赖年龄限制（与 dweb `src/utils/runtime.ts` 同一套做法）
 *
 * @module
 */

import {
  exists,
  getEnv,
  IS_DENO,
  join,
  readTextFile,
  writeTextFile,
} from "@dreamer/runtime-adapter";

/**
 * Deno 2.9 起默认拒绝 24 小时内新发布的 JSR/npm 版本。
 * 升级刚发布的 foundry 时要显式关掉，否则 `deno install` 选不到新版本。
 */
export const DENO_FRESH_DEP_ARG = "--minimum-dependency-age=0";

/**
 * 在 Deno 参数列表的入口说明符前插入 {@link DENO_FRESH_DEP_ARG}。
 * Bun / Node 原样返回。
 */
export function withFreshDependencyAge(args: string[]): string[] {
  if (!IS_DENO) return args;
  if (
    args.some((arg) =>
      arg.startsWith("--minimum-dependency-age") ||
      arg.startsWith("--min-dep-age")
    )
  ) {
    return args;
  }
  const last = args[args.length - 1];
  if (last && !last.startsWith("-")) {
    return [...args.slice(0, -1), DENO_FRESH_DEP_ARG, last];
  }
  return [...args, DENO_FRESH_DEP_ARG];
}

/**
 * 让全局 wrapper 启动时允许刚发布的 foundry 版本。
 *
 * 与 dweb 不同：foundry **保留** wrapper 里的 `--config`。
 * dweb 去掉 `--config` 是为了让 CLI 读到用户项目的 deno.json；foundry 特意在本地安装时传
 * `--config`，避免在子目录运行时用到子目录的 deno.json。实测远程 JSR 安装生成的 wrapper
 * 去掉 `--config` 后，会受当前目录 deno.json 影响（例如 `"nodeModulesDir": "manual"`
 * 且缺少依赖时报 npm 包找不到）。保留 `--config` 后，隔离配置里的 deno.lock 已固定版本，
 * 再补上年龄参数，即使隔离 lock 缺失也能启动刚发布的版本。
 */
export function allowFreshDepsInDenoWrapper(content: string): string {
  if (
    content.includes("--minimum-dependency-age") ||
    content.includes("--min-dep-age")
  ) {
    return content;
  }
  return content.replace(
    /(deno(?:\.exe)?\s+run\b)/i,
    `$1 ${DENO_FRESH_DEP_ARG}`,
  );
}

/**
 * 安装成功后改写 ~/.deno/bin 下的 foundry wrapper，写入年龄参数（保留 --config）。
 * 仅处理 Deno 生成的 wrapper；失败时忽略，不阻塞安装流程。
 */
export async function allowFreshDepsInGlobalCliWrapper(cliName = "foundry"): Promise<void> {
  if (!IS_DENO) return;
  try {
    const installRoot = getEnv("DENO_INSTALL_ROOT") ||
      (getEnv("HOME") ? join(getEnv("HOME")!, ".deno") : undefined) ||
      (getEnv("USERPROFILE") ? join(getEnv("USERPROFILE")!, ".deno") : undefined);

    if (!installRoot) return;

    const binDir = join(installRoot, "bin");
    const candidates = [
      join(binDir, cliName),
      join(binDir, `${cliName}.cmd`),
      join(binDir, `${cliName}.ps1`),
    ];

    for (const file of candidates) {
      if (await exists(file)) {
        const content = await readTextFile(file);
        if (!/\bdeno(?:\.exe)?\s+run\b/i.test(content)) continue;
        const updated = allowFreshDepsInDenoWrapper(content);
        if (updated !== content) {
          await writeTextFile(file, updated);
        }
      }
    }
  } catch {
    // 忽略清理异常，不阻塞主流程
  }
}
