import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("cross-spawn", () => ({ default: spawn }));

import { runFormatter } from "../src/features/commonFormatter/process";

it("stdin 报 EPIPE 时即使退出码为 0 也拒绝空输出", async () => {
	vi.useFakeTimers();
	try {
		const child = new EventEmitter();
		const stdin = Object.assign(new EventEmitter(), { end: vi.fn() });
		const pipe = () => Object.assign(new EventEmitter(), { destroy: vi.fn() });
		spawn.mockReturnValue(
			Object.assign(child, { stdin, stdout: pipe(), stderr: pipe(), kill: vi.fn() })
		);
		const result = runFormatter(
			{ command: "stub", args: [], cwd: ".", env: {}, timeout: 1000 },
			"fixture",
			new AbortController().signal
		);
		const rejected = expect(result).rejects.toThrow("无法向格式化进程写入文档");
		stdin.emit("error", Object.assign(new Error("pipe closed"), { code: "EPIPE" }));
		child.emit("close", 0, null);
		await vi.advanceTimersByTimeAsync(250);
		await rejected;
	} finally {
		vi.useRealTimers();
	}
});
