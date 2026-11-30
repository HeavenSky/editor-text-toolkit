import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { Eol } from "./alignByRegex/block";
import type { NormalizationRule } from "./diff/core";

export const MAX_REGEX_TEXT_LENGTH = 8 * 1024 * 1024;
export const MAX_REGEX_SOURCE_LENGTH = 16 * 1024;
const TIMEOUT_MS = 2000;
const MAX_WORKERS = 2;
const MAX_QUEUED_TASKS = 64;

export type RegexTask =
	| { kind: "normalize"; text: string; rules: NormalizationRule[] }
	| { kind: "align"; text: string; pattern: string; eol: Eol; tabSize: number };

type Output<Task extends RegexTask> = Task extends { kind: "normalize" } ? string : string[];

let active = 0;
const pending: (() => void)[] = [];

export function runRegexTask<Task extends RegexTask>(
	task: Task,
	signal?: AbortSignal
): Promise<Output<Task>> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted || task.text.length > MAX_REGEX_TEXT_LENGTH) {
			reject(new Error("正则任务已取消或输入超过上限"));
			return;
		}
		const cancelQueued = (): void => {
			const index = pending.indexOf(start);
			if (index >= 0) pending.splice(index, 1);
			reject(new Error("正则任务已取消"));
		};
		const start = (): void => {
			signal?.removeEventListener("abort", cancelQueued);
			active++;
			void perform<Output<Task>>(task, signal)
				.then(resolve, reject)
				.finally(() => {
					active--;
					pending.shift()?.();
				});
		};
		if (active < MAX_WORKERS) start();
		else if (pending.length >= MAX_QUEUED_TASKS) reject(new Error("正则任务队列已满"));
		else {
			pending.push(start);
			signal?.addEventListener("abort", cancelQueued, { once: true });
		}
	});
}

function perform<T>(task: RegexTask, signal?: AbortSignal): Promise<T> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(join(__dirname, "regex-worker.js"), {
			workerData: task,
			env: {},
			execArgv: [],
			resourceLimits: { maxOldGenerationSizeMb: 128 },
		});
		let finished = false;
		const finish = (result: { value: T } | { error: Error }): void => {
			if (finished) return;
			finished = true;
			clearTimeout(timeout);
			signal?.removeEventListener("abort", cancel);
			void worker.terminate().then(() => {
				if ("error" in result) reject(result.error);
				else resolve(result.value);
			}, reject);
		};
		const cancel = (): void => finish({ error: new Error("正则任务已取消") });
		const timeout = setTimeout(() => finish({ error: new Error("正则任务超时") }), TIMEOUT_MS);
		signal?.addEventListener("abort", cancel, { once: true });
		worker.once("message", (value: T) => finish({ value }));
		worker.on("error", error =>
			finish({ error: error instanceof Error ? error : new Error("正则工作线程出错") })
		);
		worker.once("exit", () => finish({ error: new Error("正则工作线程已退出") }));
	});
}
