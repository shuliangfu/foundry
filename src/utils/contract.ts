/**
 * @title Contract Utils
 * @description Contract loading utilities
 * 使用 @dreamer/runtime-adapter 兼容 Deno 和 Bun
 */

import { existsSync, getEnv, join, readdirSync, readTextFileSync } from "@dreamer/runtime-adapter";
import { DEFAULT_NETWORK } from "../constants/index.ts";
import { $tr } from "../i18n.ts";
import { logger } from "./logger.ts";
import { resolveAbiDir } from "./abi-path.ts";

/**
 * 合约接口
 */
export interface Contract {
  contractName: string;
  address: string;
  abi: unknown[];
}

/**
 * 加载指定环境的所有合约 ABI
 * @param env 网络名，未传入时从环境变量 WEB3_ENV 读取，仍无则使用默认网络常量
 */
export function loadContracts(env?: string, chain?: string): Record<string, Contract> {
  const network = env ?? getEnv("WEB3_ENV") ?? DEFAULT_NETWORK;
  const abiDir = resolveAbiDir(chain, network);
  const contracts: Record<string, Contract> = {};

  try {
    if (!existsSync(abiDir)) {
      return contracts;
    }

    for (const entry of readdirSync(abiDir)) {
      if (entry.isFile && entry.name.endsWith(".json")) {
        const filePath = join(abiDir, entry.name);
        try {
          const fileContent = readTextFileSync(filePath);
          const contract = JSON.parse(fileContent);

          if (contract.contractName && contract.address && contract.abi) {
            contracts[contract.contractName] = {
              contractName: contract.contractName,
              address: contract.address,
              abi: contract.abi,
            };
          }
        } catch (error) {
          logger.error($tr("foundry.utils.contractReadFileFailed", { path: filePath }), error);
        }
      }
    }
  } catch (error) {
    logger.error($tr("foundry.utils.contractReadAbiDirFailed", { path: abiDir }), error);
  }

  return contracts;
}
