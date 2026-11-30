import { parentPort, workerData } from "node:worker_threads";
import { Block } from "./alignByRegex/block";
import { applyRules } from "./diff/core";
import { MAX_REGEX_SOURCE_LENGTH, MAX_REGEX_TEXT_LENGTH, type RegexTask } from "./regexTask";

const task = workerData as RegexTask;

if (task.kind === "normalize") {
	parentPort!.postMessage(applyRules(task.text, task.rules, MAX_REGEX_TEXT_LENGTH));
} else {
	if (task.pattern.length > MAX_REGEX_SOURCE_LENGTH) throw new Error("正则表达式超过长度上限");
	const block = new Block(task.text, task.pattern, 0, task.eol);
	parentPort!.postMessage(
		block
			.trim()
			.align(task.tabSize, MAX_REGEX_TEXT_LENGTH - task.text.length)
			.lines.map(line => line.parts.map(part => part.value).join(""))
	);
}
