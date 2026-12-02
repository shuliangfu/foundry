/**
 * @title Chain config and ABI path tests
 * @description Covers defaultChain, --chain / WEB3_CHAIN, multi-chain config,
 * URL trimming, privateKey 0x normalization, ABI output paths, and legacy format.
 */

import { afterEach, beforeEach, describe, expect, it } from "@dreamer/test";
import {
  cwd,
  existsSync,
  getEnv,
  join,
  mkdir,
  remove,
  setEnv,
  writeTextFile,
} from "@dreamer/runtime-adapter";
import { ConfigurationError } from "../src/errors/index.ts";
import {
  clearWeb3ConfigCache,
  getDefaultChain,
  loadWeb3ConfigSync,
  resolveChainName,
} from "../src/utils/web3.ts";
import {
  extractChainFromAbiDir,
  extractNetworkFromAbiDir,
  getAbiDir,
  resolveAbiDir,
} from "../src/utils/abi-path.ts";
import { ConfigManager } from "../src/config/manager.ts";

const ANVIL_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const ANVIL_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const FAKE_ADDRESS = "0x1234567890123456789012345678901234567890";
const FAKE_KEY_NO_PREFIX = "0000000000000000000000000000000000000000000000000000000000000001";
const FAKE_KEY_PREFIXED = "0x0000000000000000000000000000000000000000000000000000000000000001";

const testRoot = join(cwd(), "tests", "data", "test-chain-config-project");

const multiChainConfig = {
  defaultChain: "bsc",
  network: {
    bsc: {
      local: {
        chainId: 31337,
        rpcUrl: " http://127.0.0.1:8545 ",
        wssUrl: " ws://127.0.0.1:8545 ",
        accounts: [{ address: ` ${ANVIL_ADDRESS} `, privateKey: ANVIL_KEY }],
      },
      testnet: {
        chainId: 97,
        rpcUrl: "https://bsc-testnet.example.com",
        wssUrl: "wss://bsc-testnet.example.com",
        accounts: [{ address: FAKE_ADDRESS, privateKey: FAKE_KEY_NO_PREFIX }],
      },
      mainnet: {
        chainId: 56,
        rpcUrl: "https://bsc-mainnet.example.com",
        wssUrl: "wss://bsc-mainnet.example.com",
        accounts: [{ address: FAKE_ADDRESS, privateKey: FAKE_KEY_PREFIXED }],
      },
    },
    eth: {
      local: {
        chainId: 31337,
        rpcUrl: "http://127.0.0.1:8545",
        wssUrl: "ws://127.0.0.1:8545",
        accounts: [{ address: ANVIL_ADDRESS, privateKey: ANVIL_KEY }],
      },
      testnet: {
        chainId: 11155111,
        rpcUrl: "https://sepolia.example.com",
        wssUrl: "wss://sepolia.example.com",
        accounts: [{ address: FAKE_ADDRESS, privateKey: FAKE_KEY_PREFIXED }],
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
      wssUrl: "ws://127.0.0.1:8545",
      accounts: [{ address: ANVIL_ADDRESS, privateKey: ANVIL_KEY }],
    },
    testnet: {
      chainId: 97,
      rpcUrl: "https://bsc-testnet.example.com",
      wssUrl: "wss://bsc-testnet.example.com",
      accounts: [{ address: FAKE_ADDRESS, privateKey: FAKE_KEY_PREFIXED }],
    },
  },
};

let savedWeb3Env: string | undefined;
let savedWeb3Chain: string | undefined;

async function writeConfig(dir: string, config: unknown): Promise<void> {
  await mkdir(join(dir, "config"), { recursive: true });
  await writeTextFile(join(dir, "config", "web3.json"), JSON.stringify(config, null, 2));
}

describe("多链配置解析与 ABI 路径", () => {
  beforeEach(async () => {
    savedWeb3Env = getEnv("WEB3_ENV");
    savedWeb3Chain = getEnv("WEB3_CHAIN");
    setEnv("WEB3_ENV", "local");
    setEnv("WEB3_CHAIN", "");
    clearWeb3ConfigCache();
    await mkdir(testRoot, { recursive: true });
    await writeConfig(testRoot, multiChainConfig);
  });

  afterEach(async () => {
    if (savedWeb3Env !== undefined) setEnv("WEB3_ENV", savedWeb3Env);
    if (savedWeb3Chain !== undefined) setEnv("WEB3_CHAIN", savedWeb3Chain);
    clearWeb3ConfigCache();
    if (existsSync(testRoot)) {
      await remove(testRoot, { recursive: true });
    }
  });

  describe("loadWeb3ConfigSync 新格式", () => {
    it("未指定 chain 时应使用 defaultChain", () => {
      const config = loadWeb3ConfigSync(testRoot);
      expect(config).not.toBeNull();
      expect(config?.chain).toBe("bsc");
      expect(config?.chainId).toBe(31337);
    });

    it("应根据 WEB3_ENV 选择 local / testnet / mainnet", () => {
      setEnv("WEB3_ENV", "testnet");
      const testnet = loadWeb3ConfigSync(testRoot);
      expect(testnet?.chainId).toBe(97);
      expect(testnet?.chain).toBe("bsc");
      expect(testnet?.rpcUrl).toBe("https://bsc-testnet.example.com");

      setEnv("WEB3_ENV", "mainnet");
      const mainnet = loadWeb3ConfigSync(testRoot);
      expect(mainnet?.chainId).toBe(56);
      expect(mainnet?.rpcUrl).toBe("https://bsc-mainnet.example.com");
    });

    it("应根据 WEB3_CHAIN 或 options.chain 选择链", () => {
      setEnv("WEB3_CHAIN", "eth");
      setEnv("WEB3_ENV", "testnet");
      const viaEnv = loadWeb3ConfigSync(testRoot);
      expect(viaEnv?.chain).toBe("eth");
      expect(viaEnv?.chainId).toBe(11155111);

      const viaOption = loadWeb3ConfigSync(testRoot, { chain: "bsc", network: "mainnet" });
      expect(viaOption?.chain).toBe("bsc");
      expect(viaOption?.chainId).toBe(56);
    });

    it("应裁剪 rpcUrl / wssUrl 以及 address 的首尾空格", () => {
      const config = loadWeb3ConfigSync(testRoot, { chain: "bsc", network: "local" });
      expect(config?.rpcUrl).toBe("http://127.0.0.1:8545");
      expect(config?.wssUrl).toBe("ws://127.0.0.1:8545");
      expect(config?.accounts[0].address).toBe(ANVIL_ADDRESS);
    });

    it("privateKey 无 0x 前缀时应自动补上", () => {
      const config = loadWeb3ConfigSync(testRoot, { chain: "bsc", network: "testnet" });
      expect(config?.accounts[0].privateKey).toBe(FAKE_KEY_PREFIXED);
    });

    it("privateKey 已有 0x 前缀时应保持可用", () => {
      const config = loadWeb3ConfigSync(testRoot, { chain: "bsc", network: "mainnet" });
      expect(config?.accounts[0].privateKey).toBe(FAKE_KEY_PREFIXED);
    });

    it("未知 chain 时应抛出 ConfigurationError", () => {
      expect(() => loadWeb3ConfigSync(testRoot, { chain: "polygon" })).toThrow(ConfigurationError);
    });

    it("同一 chain+network 应命中缓存，切换后返回不同配置", () => {
      const a = loadWeb3ConfigSync(testRoot, { chain: "bsc", network: "local" });
      const b = loadWeb3ConfigSync(testRoot, { chain: "bsc", network: "local" });
      const c = loadWeb3ConfigSync(testRoot, { chain: "eth", network: "testnet" });
      expect(a).toBe(b);
      expect(c).not.toBe(a);
      expect(c?.chainId).toBe(11155111);
    });
  });

  describe("resolveChainName / getDefaultChain", () => {
    it("getDefaultChain 应返回 defaultChain", () => {
      expect(getDefaultChain(testRoot)).toBe("bsc");
    });

    it("选项优先于环境变量，环境变量优先于 defaultChain", () => {
      setEnv("WEB3_CHAIN", "eth");
      expect(resolveChainName(undefined, testRoot)).toBe("eth");
      expect(resolveChainName("bsc", testRoot)).toBe("bsc");
      setEnv("WEB3_CHAIN", "");
      expect(resolveChainName("  ", testRoot)).toBe("bsc");
      expect(resolveChainName(undefined, testRoot)).toBe("bsc");
    });
  });

  describe("旧格式兼容", () => {
    it("应解析 { chain, network.local|testnet|mainnet } 并带上 chain", async () => {
      const legacyRoot = join(testRoot, "legacy");
      await writeConfig(legacyRoot, legacyConfig);
      clearWeb3ConfigCache();
      setEnv("WEB3_ENV", "testnet");
      const config = loadWeb3ConfigSync(legacyRoot);
      expect(config?.chain).toBe("bsc");
      expect(config?.chainId).toBe(97);
      expect(config?.rpcUrl).toBe("https://bsc-testnet.example.com");
    });
  });

  describe("ABI 路径", () => {
    it("getAbiDir 应生成 build/abi/<chain>/<network>", () => {
      const dir = getAbiDir("bsc", "testnet", testRoot);
      expect(dir).toBe(join(testRoot, "build", "abi", "bsc", "testnet"));
    });

    it("无 chain 时 getAbiDir 应回退到 build/abi/<network>", () => {
      setEnv("WEB3_CHAIN", "");
      const dir = getAbiDir(undefined, "local", testRoot);
      expect(dir).toBe(join(testRoot, "build", "abi", "local"));
    });

    it("resolveAbiDir 在新路径不存在时应回退到旧路径", async () => {
      const legacyDir = join(testRoot, "build", "abi", "testnet");
      await mkdir(legacyDir, { recursive: true });
      const resolved = resolveAbiDir("bsc", "testnet", testRoot);
      expect(resolved).toBe(legacyDir);
    });

    it("resolveAbiDir 在新路径存在时应使用链目录", async () => {
      const chained = join(testRoot, "build", "abi", "bsc", "testnet");
      await mkdir(chained, { recursive: true });
      const resolved = resolveAbiDir("bsc", "testnet", testRoot);
      expect(resolved).toBe(chained);
    });

    it("extractNetworkFromAbiDir 应支持新路径和旧路径", () => {
      expect(extractNetworkFromAbiDir("build/abi/bsc/testnet")).toBe("testnet");
      expect(extractNetworkFromAbiDir("build/abi/bsc/local")).toBe("local");
      expect(extractNetworkFromAbiDir("build/abi/testnet")).toBe("testnet");
      expect(extractNetworkFromAbiDir("project/build/abi/mainnet/contracts")).toBe("mainnet");
      expect(extractNetworkFromAbiDir("build\\abi\\bsc\\mainnet")).toBe("mainnet");
      expect(extractNetworkFromAbiDir("some/other/path/local")).toBe("local");
    });

    it("extractChainFromAbiDir 应从新路径取出链名", () => {
      expect(extractChainFromAbiDir("build/abi/bsc/testnet")).toBe("bsc");
      expect(extractChainFromAbiDir("build/abi/eth/local")).toBe("eth");
      expect(extractChainFromAbiDir("build/abi/testnet")).toBeUndefined();
    });
  });

  describe("ConfigManager 按 chain / network 取值", () => {
    it("getWeb3Config 应使用传入的 network 与 chain", () => {
      const manager = ConfigManager.getInstance();
      manager.clearCache();
      manager.initialize(testRoot);
      const config = manager.getWeb3Config("testnet", "eth");
      expect(config.chain).toBe("eth");
      expect(config.chainId).toBe(11155111);
    });
  });
});
