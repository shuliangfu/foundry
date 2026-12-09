/**
 * @title Deploy confirmations resolution tests
 * @description 部署确认数解析：显式传入 > config/web3.json 当前链当前网络 > 内置默认。
 * 覆盖多链格式、旧格式、0 值、非法值，以及 CLI 不再带默认确认数。
 */

import { afterEach, beforeEach, describe, expect, it } from "@dreamer/test";
import {
  cwd,
  deleteEnv,
  existsSync,
  getEnv,
  join,
  mkdir,
  readTextFileSync,
  remove,
  setEnv,
  writeTextFile,
} from "@dreamer/runtime-adapter";
import {
  clearWeb3ConfigCache,
  parseConfirmationsValue,
  readWeb3Confirmations,
  resolveDeployConfirmations,
} from "../src/utils/web3.ts";

const testRoot = join(cwd(), "tests", "data", "test-confirmations-project");

const multiChainConfig = {
  defaultChain: "bsc",
  network: {
    bsc: {
      local: {
        chainId: 31337,
        rpcUrl: "http://127.0.0.1:8545",
        confirmations: 0,
        accounts: [],
      },
      testnet: {
        chainId: 97,
        rpcUrl: "https://bsc-testnet.example.com",
        confirmations: 5,
        accounts: [],
      },
      mainnet: {
        chainId: 56,
        rpcUrl: "https://bsc-mainnet.example.com",
        accounts: [],
      },
    },
    eth: {
      local: {
        chainId: 31337,
        rpcUrl: "http://127.0.0.1:8545",
        confirmations: 1,
        accounts: [],
      },
    },
  },
};

const legacyConfig = {
  chain: "bsc",
  network: {
    local: {
      chainId: 31337,
      rpcUrl: "http://127.0.0.1:8545",
      confirmations: 0,
      accounts: [],
    },
    testnet: {
      chainId: 97,
      rpcUrl: "https://bsc-testnet.example.com",
      accounts: [],
    },
  },
};

async function writeConfig(config: unknown): Promise<void> {
  await mkdir(join(testRoot, "config"), { recursive: true });
  await writeTextFile(join(testRoot, "config", "web3.json"), JSON.stringify(config, null, 2));
  clearWeb3ConfigCache();
}

let savedWeb3Env: string | undefined;
let savedWeb3Chain: string | undefined;

describe("部署确认数配置", () => {
  beforeEach(async () => {
    savedWeb3Env = getEnv("WEB3_ENV");
    savedWeb3Chain = getEnv("WEB3_CHAIN");
    deleteEnv("WEB3_ENV");
    deleteEnv("WEB3_CHAIN");
    await mkdir(testRoot, { recursive: true });
    await writeConfig(multiChainConfig);
  });

  afterEach(async () => {
    if (savedWeb3Env !== undefined) setEnv("WEB3_ENV", savedWeb3Env);
    else deleteEnv("WEB3_ENV");
    if (savedWeb3Chain !== undefined) setEnv("WEB3_CHAIN", savedWeb3Chain);
    else deleteEnv("WEB3_CHAIN");
    clearWeb3ConfigCache();
    if (existsSync(testRoot)) {
      await remove(testRoot, { recursive: true });
    }
  });

  describe("parseConfirmationsValue", () => {
    it("接受非负整数和纯数字字符串，包括 0", () => {
      expect(parseConfirmationsValue(0)).toBe(0);
      expect(parseConfirmationsValue(3)).toBe(3);
      expect(parseConfirmationsValue("0")).toBe(0);
      expect(parseConfirmationsValue(" 2 ")).toBe(2);
    });

    it("非法值视为未配置", () => {
      expect(parseConfirmationsValue(-1)).toBeUndefined();
      expect(parseConfirmationsValue(1.5)).toBeUndefined();
      expect(parseConfirmationsValue(NaN)).toBeUndefined();
      expect(parseConfirmationsValue("abc")).toBeUndefined();
      expect(parseConfirmationsValue("")).toBeUndefined();
      expect(parseConfirmationsValue(undefined)).toBeUndefined();
    });
  });

  describe("readWeb3Confirmations 多链格式", () => {
    it("按链和网络读取 confirmations", () => {
      expect(readWeb3Confirmations("bsc", "local", testRoot)).toBe(0);
      expect(readWeb3Confirmations("bsc", "testnet", testRoot)).toBe(5);
      expect(readWeb3Confirmations("eth", "local", testRoot)).toBe(1);
    });

    it("未指定链时使用 defaultChain", () => {
      expect(readWeb3Confirmations(undefined, "testnet", testRoot)).toBe(5);
    });

    it("节点没有 confirmations 时返回 undefined", () => {
      expect(readWeb3Confirmations("bsc", "mainnet", testRoot)).toBeUndefined();
    });

    it("请求的网络节点不存在时不回退到 local", () => {
      expect(readWeb3Confirmations("eth", "mainnet", testRoot)).toBeUndefined();
    });

    it("网络未指定时使用 WEB3_ENV", () => {
      setEnv("WEB3_ENV", "testnet");
      expect(readWeb3Confirmations("bsc", undefined, testRoot)).toBe(5);
    });
  });

  describe("readWeb3Confirmations 旧格式", () => {
    it("读取 network.<network>.confirmations", async () => {
      await writeConfig(legacyConfig);
      expect(readWeb3Confirmations(undefined, "local", testRoot)).toBe(0);
      expect(readWeb3Confirmations(undefined, "testnet", testRoot)).toBeUndefined();
    });
  });

  describe("resolveDeployConfirmations 优先级", () => {
    it("显式传入优先于 web3.json", () => {
      expect(resolveDeployConfirmations(3, "bsc", "local", testRoot)).toBe(3);
      expect(resolveDeployConfirmations(0, "bsc", "testnet", testRoot)).toBe(0);
    });

    it("未显式传入时使用 web3.json 当前网络", () => {
      expect(resolveDeployConfirmations(undefined, "bsc", "local", testRoot)).toBe(0);
      expect(resolveDeployConfirmations(undefined, "bsc", "testnet", testRoot)).toBe(5);
    });

    it("都未配置时返回 undefined，交给内置默认", () => {
      expect(resolveDeployConfirmations(undefined, "bsc", "mainnet", testRoot)).toBeUndefined();
    });
  });

  it("CLI 的 --confirmations 不再设置 defaultValue", () => {
    const cliSource = readTextFileSync(join(cwd(), "src", "cli.ts"));
    const start = cliSource.indexOf('name: "confirmations"');
    expect(start).toBeGreaterThanOrEqual(0);
    const block = cliSource.slice(start, cliSource.indexOf("})", start));
    // 注释里会提到 defaultValue，只检查是否真的设置了该选项
    expect(/defaultValue\s*:/.test(block)).toBe(false);
  });
});
