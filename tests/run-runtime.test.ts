/**
 * foundry run 的 runtime：参数解析，以及导出 run 的识别。
 */
import { describe, expect, it } from "@dreamer/test";
import {
  applyRunMode,
  createRuntime,
  forwardRunScriptArgs,
  parseScriptArgs,
  scriptExportsRun,
} from "../src/cmd/run.ts";

const ACCOUNT = {
  address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
};

describe("scriptExportsRun", () => {
  it("识别导出的 run", () => {
    expect(scriptExportsRun("export async function run(runtime: Runtime) {}")).toBe(true);
    expect(scriptExportsRun("export function run(runtime) {\n}")).toBe(true);
    expect(scriptExportsRun("export const run = async () => {}")).toBe(true);
    expect(scriptExportsRun("export { run }")).toBe(true);
  });

  it("忽略注释和普通脚本", () => {
    expect(scriptExportsRun("// export async function run(runtime) {}\nconsole.log(1)")).toBe(
      false,
    );
    expect(scriptExportsRun("/* export function run(x) {} */\nconst run = 1")).toBe(false);
    expect(scriptExportsRun("async function main() {}\nmain()")).toBe(false);
  });
});

describe("parseScriptArgs", () => {
  it("位置参数按数组读，命名参数按属性读", () => {
    const parsed = parseScriptArgs(["100", "200", "--amount", "200"]);
    expect(parsed[0]).toBe("100");
    expect(parsed[1]).toBe("200");
    expect(parsed.length).toBe(2);
    expect(parsed._[0]).toBe("100");
    expect(parsed.amount).toBe("200");
    expect(parsed.includes("200")).toBe(true);
    expect(parsed._).toBe(parsed);
  });

  it("参数名按写进去的名字读取，布尔开关不吃掉下一个参数", () => {
    const parsed = parseScriptArgs([
      "--fee",
      "3",
      "-t",
      "0xabc",
      "--note=hi",
      "--broadcast",
      "0x111",
    ]);
    expect(parsed.fee).toBe("3");
    expect(parsed.t).toBe("0xabc");
    expect(parsed.note).toBe("hi");
    expect(parsed.account).toBe(undefined);
    expect(parsed.broadcast).toBe(true);
    expect(parsed[0]).toBe("0x111");
    expect(parsed.length).toBe(1);
  });

  it("保留带值的选项，不把值当成位置参数", () => {
    const parsed = parseScriptArgs([
      "--broadcast",
      "0xabc",
      "--signatures",
      "27:0x1:0x2",
      "--allowed=false",
    ]);
    expect(parsed.broadcast).toBe(true);
    expect(parsed.signatures).toBe("27:0x1:0x2");
    expect(parsed.allowed).toBe("false");
    expect([...parsed]).toEqual(["0xabc"]);
  });

  it("单独的开关是布尔值，短名不会抄到另一个名字", () => {
    const parsed = parseScriptArgs(["--dry", "--account", "0xabc", "-a"]);
    expect(parsed.dry).toBe(true);
    expect(parsed.account).toBe("0xabc");
    expect(parsed.a).toBe(true);
    expect(parsed.length).toBe(0);
  });

  it("prepare 和 revoke 不吃掉下一个参数", () => {
    const parsed = parseScriptArgs(["--prepare", "--revoke", "0xabc", "--fee", "1"]);
    expect(parsed.prepare).toBe(true);
    expect(parsed.revoke).toBe(true);
    expect(parsed[0]).toBe("0xabc");
    expect(parsed.fee).toBe("1");
  });
});

describe("forwardRunScriptArgs", () => {
  it("把脚本参数留在 -- 后面，网络参数仍交给 foundry", () => {
    expect(forwardRunScriptArgs([
      "run",
      "scripts/xxx.ts",
      "100",
      "200",
    ])).toEqual(["run", "--", "scripts/xxx.ts", "100", "200"]);
    expect(forwardRunScriptArgs([
      "run",
      "scripts/xxx.ts",
      "--amount",
      "200",
      "-n",
      "testnet",
      "--chain",
      "bsc",
    ])).toEqual([
      "run",
      "-n",
      "testnet",
      "--chain",
      "bsc",
      "--",
      "scripts/xxx.ts",
      "--amount",
      "200",
    ]);
    expect(forwardRunScriptArgs(["deploy", "-n", "local"])).toEqual(["deploy", "-n", "local"]);
    expect(forwardRunScriptArgs([
      "run",
      "--network=testnet",
      "scripts/xxx.ts",
      "-t",
      "0xabc",
      "--help",
    ])).toEqual([
      "run",
      "--network=testnet",
      "--help",
      "--",
      "scripts/xxx.ts",
      "-t",
      "0xabc",
    ]);
    expect(forwardRunScriptArgs([
      "run",
      "--dry-run",
      "-n",
      "testnet",
      "scripts/xxx.ts",
    ])).toEqual([
      "run",
      "--dry-run",
      "-n",
      "testnet",
      "--",
      "scripts/xxx.ts",
    ]);
  });
});

describe("applyRunMode", () => {
  it("不加 --dry-run 就上链，加上就去掉 broadcast", () => {
    expect(applyRunMode(["--fee", "3"], false)).toEqual(["--fee", "3", "--broadcast"]);
    expect(applyRunMode(["--broadcast", "--fee", "3"], false)).toEqual([
      "--fee",
      "3",
      "--broadcast",
    ]);
    expect(applyRunMode(["--fee", "3", "--broadcast"], true)).toEqual(["--fee", "3"]);
  });
});

describe("createRuntime", () => {
  it("用配置组装网络、账户和参数，stringify 不含私钥", () => {
    const runtime = createRuntime({
      network: "local",
      chain: "bsc",
      chainId: 31337,
      rpcUrl: "http://127.0.0.1:8545",
      wssUrl: "ws://127.0.0.1:8545",
      accounts: [ACCOUNT],
    }, ["--prepare", "0x0000000000000000000000000000000000000001"]);

    expect(runtime.network).toBe("local");
    expect(runtime.chain).toBe("bsc");
    expect(runtime.chainId).toBe(31337);
    expect(runtime.rpcUrl).toBe("http://127.0.0.1:8545");
    expect(runtime.wssUrl).toBe("ws://127.0.0.1:8545");
    expect(runtime.address).toBe(ACCOUNT.address);
    expect(runtime.accounts).toEqual([ACCOUNT.address]);
    expect(runtime.prepare).toBe(true);
    expect(runtime.broadcast).toBe(false);
    expect(runtime.hasFlag("prepare")).toBe(true);
    expect(runtime.args[0]).toBe("0x0000000000000000000000000000000000000001");
    expect(runtime.positionals()).toEqual(["0x0000000000000000000000000000000000000001"]);
    expect(runtime.web3).toBe(runtime.loadContract);
    const cmdNames = [
      "prompt",
      "input",
      "confirm",
      "select",
      "multiSelect",
      "pause",
      "interactiveMenu",
      "interactiveMultiMenu",
      "interactiveMenuSearch",
      "table",
    ] as const;
    expect(Object.keys(runtime.cmd).sort()).toEqual([...cmdNames].sort());
    for (const name of cmdNames) {
      expect(typeof runtime.cmd[name]).toBe("function");
    }
    expect(runtime.signer().privateKey).toBe(ACCOUNT.privateKey);
    expect(runtime.signers()).toEqual([ACCOUNT]);
    expect(runtime.signers()[0]).not.toBe(runtime.signer());
    expect(runtime.toWei("1")).toBe("1000000000000000000");
    expect(runtime.parseAddress(ACCOUNT.address, "account")).toBe(ACCOUNT.address);
    expect(JSON.stringify(runtime).includes(ACCOUNT.privateKey.slice(2))).toBe(false);
  });

  it("option 只返回字符串，非法地址会被拒绝", () => {
    const runtime = createRuntime({
      network: "local",
      chain: "bsc",
      chainId: 31337,
      rpcUrl: "http://127.0.0.1:8545",
      wssUrl: "",
      accounts: [ACCOUNT],
    }, ["--fee", "3", "--dry"]);
    expect(runtime.option("fee")).toBe("3");
    expect(runtime.option("--fee")).toBe("3");
    expect(runtime.hasFlag("dry")).toBe(true);
    expect(runtime.option("dry")).toBe(undefined);
    expect(runtime.broadcast).toBe(false);
    expect(() => runtime.parseAddress("nope", "token")).toThrow();
    expect(() => runtime.parseAddress("0x0000000000000000000000000000000000000000", "token"))
      .toThrow();
    expect(runtime.parseAddress("0x0000000000000000000000000000000000000000", "token", true)).toBe(
      "0x0000000000000000000000000000000000000000",
    );
  });

  it("给没有 0x 前缀的私钥补上前缀", () => {
    const runtime = createRuntime({
      network: "testnet",
      chain: "bsc",
      chainId: 97,
      rpcUrl: "http://127.0.0.1:8545",
      wssUrl: "",
      accounts: [{
        address: ACCOUNT.address,
        privateKey: ACCOUNT.privateKey.slice(2),
      }],
    });
    expect(runtime.signer().privateKey).toBe(ACCOUNT.privateKey);
  });

  it("没有账户时失败", () => {
    expect(() =>
      createRuntime({
        network: "local",
        chain: "bsc",
        chainId: 31337,
        rpcUrl: "http://127.0.0.1:8545",
        wssUrl: "",
        accounts: [],
      })
    ).toThrow();
  });
});
