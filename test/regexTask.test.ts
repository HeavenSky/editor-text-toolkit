import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const createWorker = vi.hoisted(() => vi.fn());
vi.mock("node:worker_threads", () => ({
	Worker: class {
		constructor() {
			return createWorker();
		}
	},
}));

import { runRegexTask } from "../src/features/regexTask";

const task = { kind: "normalize", text: "abc", rules: [] } as const;
const worker = () => Object.assign(new EventEmitter(), { terminate: vi.fn(async () => 0) });

beforeEach(() => {
	vi.useFakeTimers();
	createWorker.mockReset();
});
afterEach(() => vi.useRealTimers());

it("超时终止无响应工作线程, 下一项任务仍可完成", async () => {
	const slow = worker();
	const next = worker();
	createWorker.mockReturnValueOnce(slow).mockReturnValueOnce(next);
	const rejected = expect(runRegexTask({ ...task, rules: [] })).rejects.toThrow("正则任务超时");
	await vi.advanceTimersByTimeAsync(2000);
	await rejected;
	expect(slow.terminate).toHaveBeenCalledOnce();

	const normal = runRegexTask({ ...task, rules: [] });
	next.emit("message", "ABC");
	await expect(normal).resolves.toBe("ABC");
	expect(next.terminate).toHaveBeenCalledOnce();
});

it("取消进行中的工作会终止线程", async () => {
	const active = worker();
	createWorker.mockReturnValueOnce(active);
	const controller = new AbortController();
	const rejected = expect(
		runRegexTask({ ...task, rules: [] }, controller.signal)
	).rejects.toThrow("正则任务已取消");
	controller.abort();
	await rejected;
	expect(active.terminate).toHaveBeenCalledOnce();
});
