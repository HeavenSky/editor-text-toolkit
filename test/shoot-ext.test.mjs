import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const methods = vi.hoisted(() => ({ spawn: vi.fn(), connect: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: methods.spawn, spawnSync: vi.fn() }));
vi.mock("playwright-core", () => ({ chromium: { connectOverCDP: methods.connect } }));

import { launch } from "../scripts/lib/shoot-ext.mjs";

let root;
const childFor = (args, address) => {
	const proc = new EventEmitter();
	proc.stderr = Object.assign(new EventEmitter(), { setEncoding: () => proc.stderr });
	proc.kill = vi.fn(() => proc.emit("close", 0));
	queueMicrotask(() => {
		if (address) proc.stderr.emit("data", `DevTools listening on ${address}\n`);
	});
	const profile = args[args.indexOf("--user-data-dir") + 1];
	return { proc, profile };
};
const page = {
	locator: () => ({ count: async () => 1 }),
	waitForSelector: async () => {},
	context: () => ({ newCDPSession: async () => ({ send: async () => {} }) }),
};

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubEnv("SHOOT_PORT", "");
	vi.stubEnv("SHOOT_THEME_EXT", "");
	const cache = resolve(".ai-ctx/cache/shoot-tests");
	mkdirSync(cache, { recursive: true });
	root = mkdtempSync(join(cache, "run-"));
	methods.spawn.mockReset();
	methods.connect.mockReset();
	methods.connect.mockImplementation(async () => ({
		contexts: () => [{ pages: () => [page] }],
		close: async () => {},
	}));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

it("两轮使用各自的进程、配置目录和 CDP 地址, 各自独立回收", async () => {
	const children = [];
	const addresses = [43101, 43102].map(
		(port, i) => `ws://127.0.0.1:${port}/devtools/browser/0000000${i}-abc`
	);
	methods.spawn.mockImplementation((_command, args) => {
		expect(args).toContain("--remote-debugging-port=0");
		const child = childFor(args, addresses[children.length]);
		children.push(child);
		return child.proc;
	});
	const first = launch({ repo: root, id: "ett" });
	const second = launch({ repo: root, id: "ett" });
	const both = Promise.all([first, second]);
	await vi.advanceTimersByTimeAsync(10_000);
	const [a, b] = await both;
	expect(children[0].profile).not.toBe(children[1].profile);
	expect(methods.connect.mock.calls.map(([endpoint]) => endpoint)).toEqual(addresses);
	await a.close();
	expect(existsSync(children[0].profile)).toBe(false);
	expect(existsSync(children[1].profile)).toBe(true);
	expect(children[1].proc.kill).not.toHaveBeenCalled();
	await b.close();
	expect(existsSync(children[1].profile)).toBe(false);
});

it("显式端口没有本进程调试地址时安全失败并清理", async () => {
	vi.stubEnv("SHOOT_PORT", "43101");
	let child;
	methods.spawn.mockImplementation((_command, args) => {
		expect(args).toContain("--remote-debugging-port=43101");
		child = childFor(args);
		return child.proc;
	});
	const failure = expect(launch({ repo: root, id: "ett" })).rejects.toThrow("SHOOT_PORT");
	await vi.advanceTimersByTimeAsync(60_250);
	await failure;
	expect(methods.connect).not.toHaveBeenCalled();
	expect(child.proc.kill).toHaveBeenCalledOnce();
	expect(existsSync(child.profile)).toBe(false);
});
