import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";

const host = vi.hoisted(() => ({
	executeCommand: vi.fn(),
	activeTextEditor: undefined as
		| { document: { uri: { toString(): string }; languageId: string } }
		| undefined,
}));

vi.mock("vscode", () => ({
	commands: { executeCommand: host.executeCommand },
	window: {
		get activeTextEditor() {
			return host.activeTextEditor;
		},
	},
}));

import { redetectLanguage } from "../src/features/plainText/language";

const file = () => ({
	uri: { toString: () => "file:///workspace/script" },
	languageId: "plaintext",
});

beforeEach(() => {
	host.activeTextEditor = { document: file() };
	host.executeCommand.mockReset();
});

describe("重新检测纯文本模式退出后的语言", () => {
	it("VS Code 检测到语言时保留检测结果", async () => {
		const document = host.activeTextEditor!.document;
		host.executeCommand.mockImplementation(async () => {
			document.languageId = "shellscript";
		});
		await redetectLanguage(document as vscode.TextDocument);
		expect(host.executeCommand.mock.calls).toEqual([["editor.detectLanguage"]]);
	});

	it("无法检测时打开原生语言选择器", async () => {
		await redetectLanguage(host.activeTextEditor!.document as vscode.TextDocument);
		expect(host.executeCommand.mock.calls).toEqual([
			["editor.detectLanguage"],
			["workbench.action.editor.changeLanguageMode"],
		]);
	});

	it("自动检测期间切换标签页时不在别的文件上打开选择器", async () => {
		const document = host.activeTextEditor!.document;
		host.executeCommand.mockImplementation(async () => {
			host.activeTextEditor = undefined;
		});
		await redetectLanguage(document as vscode.TextDocument);
		expect(host.executeCommand.mock.calls).toEqual([["editor.detectLanguage"]]);
	});
});
