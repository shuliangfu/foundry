/**
 * ABI output path helpers: build/abi/<chain>/<network>/
 * Legacy paths build/abi/<network>/ are still resolved when reading.
 */

import { cwd, existsSync, getEnv, join } from "@dreamer/runtime-adapter";
import { DEFAULT_NETWORK } from "../constants/index.ts";

/** Supported environment names under a chain */
export const NETWORK_ENVS = new Set(["local", "testnet", "mainnet"]);

/**
 * Build the canonical ABI directory: build/abi/<chain>/<network>
 * When chain is missing, fall back to the legacy path build/abi/<network>
 */
export function getAbiDir(
  chain?: string | null,
  network?: string | null,
  projectRoot?: string,
): string {
  const net = network || getEnv("WEB3_ENV") || DEFAULT_NETWORK;
  const ch = chain || getEnv("WEB3_CHAIN") || undefined;
  const root = projectRoot || cwd();
  if (ch) {
    return join(root, "build", "abi", ch, net);
  }
  return join(root, "build", "abi", net);
}

/**
 * Resolve the ABI directory for reads: prefer the chain-scoped path when it
 * exists, otherwise fall back to the legacy build/abi/<network> path.
 * For writes, callers should use getAbiDir() so new files land under the chain.
 */
export function resolveAbiDir(
  chain?: string | null,
  network?: string | null,
  projectRoot?: string,
  abiDir?: string,
): string {
  if (abiDir) return abiDir;
  const preferred = getAbiDir(chain, network, projectRoot);
  if (existsSync(preferred)) return preferred;
  const net = network || getEnv("WEB3_ENV") || DEFAULT_NETWORK;
  const legacy = join(projectRoot || cwd(), "build", "abi", net);
  if (existsSync(legacy)) return legacy;
  return preferred;
}

/**
 * Extract the network name from an ABI directory.
 * Supports build/abi/<chain>/<network> and legacy build/abi/<network>.
 */
export function extractNetworkFromAbiDir(abiDir?: string): string {
  if (!abiDir) return getEnv("WEB3_ENV") ?? DEFAULT_NETWORK;
  const parts = abiDir.split(/[/\\]/);
  const abiIndex = parts.indexOf("abi");
  if (abiIndex >= 0) {
    const first = parts[abiIndex + 1];
    const second = parts[abiIndex + 2];
    if (second && NETWORK_ENVS.has(second)) return second;
    if (first && NETWORK_ENVS.has(first)) return first;
    if (second) return second;
    if (first) return first;
  }
  return parts[parts.length - 1] ?? getEnv("WEB3_ENV") ?? DEFAULT_NETWORK;
}

/**
 * Extract the chain name from an ABI directory.
 * For build/abi/<chain>/<network> returns the chain; for legacy paths, WEB3_CHAIN.
 */
export function extractChainFromAbiDir(abiDir?: string): string | undefined {
  if (!abiDir) {
    const fromEnv = getEnv("WEB3_CHAIN");
    return fromEnv && fromEnv.trim() !== "" ? fromEnv : undefined;
  }
  const parts = abiDir.split(/[/\\]/);
  const abiIndex = parts.indexOf("abi");
  if (abiIndex >= 0) {
    const first = parts[abiIndex + 1];
    const second = parts[abiIndex + 2];
    if (first && second && (NETWORK_ENVS.has(second) || !NETWORK_ENVS.has(first))) {
      return first;
    }
  }
  const fromEnv = getEnv("WEB3_CHAIN");
  return fromEnv && fromEnv.trim() !== "" ? fromEnv : undefined;
}
