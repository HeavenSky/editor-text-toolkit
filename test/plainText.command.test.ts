// 验证模式文档真正关闭时清理状态并还原覆盖, 语言切换的 close 事件不清理, 以及启动时恢复遗留备份.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
	const settings = {
		workspaceLanguage: {} as Record<string, unknown>,
		globalLanguage: {} as Record<string, unknown>,
	};
	const storage = new Map<string, unknown>();
	const bundle = {
		settings,
		storage,
		textDocuments: [] as { uri: { toString(): string }; languageId: string }[],
		activeEditor: undefined as unknown,
		commands: new Map<string, (...args: unknown[]) => unknown>(),
		events: new Map<string, (...args: any[]) => void>(),
		size: 0,
		sizeLimit: 0,
		warning: vi.fn(async () => undefined),
	};
	return {
		...bundle,
		get size() {
			return bundle.size;
		},
		set size(value: number) {
			bundle.size = value;
		},
		get sizeLimit() {
			return bundle.sizeLimit;
		},
		set sizeLimit(value: number) {
			bundle.sizeLimit = value;
		},
		reset() {
			settings.workspaceLanguage = {};
			settings.globalLanguage = {};
			storage.clear();
			bundle.textDocuments = [];
			bundle.activeEditor = undefined;
			bundle.commands.clear();
			bundle.events.clear();
			bundle.size = 0;
			bundle.sizeLimit = 0;
			bundle.warning.mockClear();
		},
	};
});

vi.mock("vscode", () => ({
	workspace: {
		get workspaceFolders() {
			return [];
		},
		get textDocuments() {
			return state.textDocuments;
		},
		fs: { stat: async () => ({ size: state.size }) },
		getConfiguration: () => ({
			get: (key: string, fallback: unknown) =>
				key === "editorLargeFileConfirmation" ? state.sizeLimit : fallback,
			inspect: (key: string) => ({
				workspaceLanguageValue: state.settings.workspaceLanguage[key],
				globalLanguageValue: state.settings.globalLanguage[key],
			}),
			update: async (key: string, value: unknown, _target: number) => {
				if (value === undefined) {
					delete state.settings.globalLanguage[key];
				} else {
					state.settings.globalLanguage[key] = value;
				}
			},
		}),
		onDidCloseTextDocument: (callback: (...args: any[]) => void) => {
			state.events.set("close", callback);
			return { dispose: () => {} };
		},
	},
	window: {
		get activeTextEditor() {
			return state.activeEditor;
		},
		createStatusBarItem: () => ({
			text: "",
			tooltip: "",
			command: "",
			show: () => {},
			hide: () => {},
		}),
		setStatusBarMessage: () => ({ dispose: () => {} }),
		showInformationMessage: vi.fn(),
		showWarningMessage: state.warning,
		showErrorMessage: vi.fn(),
		onDidChangeActiveTextEditor: (callback: (...args: any[]) => void) => {
			state.events.set("active", callback);
			return { dispose: () => {} };
		},
		tabGroups: {
			onDidChangeTabs: (callback: (...args: unknown[]) => void) => {
				state.events.set("tabs", callback);
				return { dispose: () => {} };
			},
			activeTabGroup: { activeTab: undefined },
		},
	},
	languages: {
		setTextDocumentLanguage: async (document: { languageId: string }, languageId: string) => {
			document.languageId = languageId;
		},
	},
	commands: {
		registerCommand: (name: string, handler: (...args: unknown[]) => unknown) => {
			state.commands.set(name, handler);
			return { dispose: () => {} };
		},
	},
	l10n: { t: (text: string) => text },
	StatusBarAlignment: { Left: 1, Right: 2 },
	TabInputText: class {
		constructor(public uri: unknown) {}
	},
	ConfigurationTarget: { Global: 1, Workspace: 2 },
}));

vi.mock("../src/features/plainText/openFile", () => ({
	cleanUpPendingAssociations: vi.fn(async () => {}),
	openDocumentsAsPlainText: vi.fn(async () => []),
}));

import { registerPlainTextMode } from "../src/features/plainText/command";
import { applyOverrides, isApplied } from "../src/features/plainText/settings";
import { overrideStorage } from "../src/features/plainText/settingsStorage";
import * as vscode from "vscode";

const STORAGE_KEY = "textToolkit.plainText.previousOverrides";

let root: string;
let currentContext: ReturnType<typeof makeContext> | undefined;
const makeContext = () =>
	({
		globalStorageUri: { fsPath: root },
		subscriptions: [],
		globalState: {
			get: (key: string) => state.storage.get(key),
			update: async (key: string, value: unknown) => {
				if (value === undefined) {
					state.storage.delete(key);
				} else {
					state.storage.set(key, value);
				}
			},
		},
	}) as never;
const context = () => (currentContext ??= makeContext());

const document = (uri: string, languageId: string) => ({
	uri: { toString: () => uri },
	languageId,
});

const editor = (document: { uri: { toString(): string }; languageId: string }) => ({
	document,
	options: {} as Record<string, unknown>,
});

/** close 处理器把清理延后了两个事件循环, 连续两轮 setTimeout 确保落定. */
const flush = async () => {
	for (let i = 0; i < 3; i++) {
		await new Promise(resolve => setTimeout(resolve, 0));
	}
};

const hasBackup = () => isApplied(context());

beforeEach(() => {
	state.reset();
	state.textDocuments = [];
	state.activeEditor = undefined;
	currentContext = undefined;
	const cache = path.resolve(".ai-ctx/cache/plain-text-tests");
	mkdirSync(cache, { recursive: true });
	root = mkdtempSync(path.join(cache, "command-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("纯文本模式文档关闭与启动恢复", () => {
	it("超过同步预算的占位页仅提供 VS Code 原生入口指引", async () => {
		state.sizeLimit = 16;
		state.size = 1024 ** 3;
		registerPlainTextMode(context());
		const uri = { scheme: "file", toString: () => "file:///large.log" } as vscode.Uri;
		state.events.get("tabs")!({ opened: [{ input: new vscode.TabInputText(uri) }] });
		await flush();
		expect(state.warning).toHaveBeenCalledWith(
			expect.stringContaining("Open Anyway"),
			"Not now",
			"Don't ask again"
		);
	});
	it("启动时恢复有写入证据的上次会话备份", async () => {
		const store = overrideStorage(root, "");
		await store.exclusive(async () =>
			store.save({
				target: 1,
				values: { "editor.wordWrap": null },
				written: { "editor.wordWrap": "on" },
				owners: {},
			})
		);
		state.settings.globalLanguage["editor.wordWrap"] = "on";
		expect(state.settings.globalLanguage["editor.wordWrap"]).toBe("on");

		registerPlainTextMode(context());
		await flush();

		expect(hasBackup()).toBe(false);
		expect(state.settings.globalLanguage["editor.wordWrap"]).toBeUndefined();
	});

	it("启动时等待旧备份选择期间依然可以切换语言", async () => {
		state.storage.set(STORAGE_KEY, { "": { target: 1, values: { "editor.wordWrap": null } } });
		state.settings.globalLanguage["editor.wordWrap"] = "bounded";
		let dismiss!: () => void;
		state.warning.mockReturnValueOnce(
			new Promise<undefined>(resolve => {
				dismiss = () => resolve(undefined);
			})
		);
		registerPlainTextMode(context());
		await vi.waitFor(() =>
			expect(state.warning).toHaveBeenCalledWith(
				expect.stringContaining("An older plain text settings backup"),
				"Keep Current Settings",
				"Restore Backup"
			)
		);
		const doc = document("file:///a.log", "log");
		state.activeEditor = editor(doc);
		state.textDocuments = [doc];
		await state.commands.get("textToolkit.plainText.toggle")!();
		expect(doc.languageId).toBe("plaintext");
		expect(state.settings.globalLanguage["editor.wordWrap"]).toBe("bounded");
		dismiss();
		await flush();
		expect(hasBackup()).toBe(true);
	});

	it("新窗口启动不会恢复另一活跃窗口的覆盖", async () => {
		const first = makeContext();
		await applyOverrides(first, { "editor.wordWrap": "on" });
		registerPlainTextMode(context());
		await flush();
		expect(state.settings.globalLanguage["editor.wordWrap"]).toBe("on");
		expect(hasBackup()).toBe(true);
	});

	it("最后一个模式文档真正关闭后清理状态并还原覆盖", async () => {
		registerPlainTextMode(context());
		const doc = document("file:///a.log", "log");
		state.activeEditor = editor(doc);
		state.textDocuments = [doc];

		await state.commands.get("textToolkit.plainText.toggle")!();
		expect(doc.languageId).toBe("plaintext");
		expect(hasBackup()).toBe(true);

		// 真正关闭: 文档从 workspace 消失.
		state.textDocuments = [];
		state.events.get("close")!(doc);
		await flush();

		expect(hasBackup()).toBe(false);
		expect(state.settings.globalLanguage["editor.wordWrap"]).toBeUndefined();
	});

	it("setTextDocumentLanguage 引发的 close 事件不清理(同 uri 文档随后重新打开)", async () => {
		registerPlainTextMode(context());
		const doc = document("file:///a.log", "log");
		state.activeEditor = editor(doc);
		state.textDocuments = [doc];
		await state.commands.get("textToolkit.plainText.toggle")!();

		state.events.get("close")!(doc);
		await flush();

		expect(hasBackup()).toBe(true);
		expect(state.settings.globalLanguage["editor.wordWrap"]).toBe("on");
	});

	it("还有一个模式文档在时关闭另一个不还原, 显式退出仍还原", async () => {
		registerPlainTextMode(context());
		const first = document("file:///a.log", "log");
		const second = document("file:///b.log", "log");
		state.activeEditor = editor(first);
		state.textDocuments = [first, second];
		await state.commands.get("textToolkit.plainText.toggle")!();

		state.activeEditor = editor(second);
		await state.commands.get("textToolkit.plainText.toggle")!();

		// 关闭 first(它已不在 textDocuments), second 仍在模式, 覆盖应保留.
		state.textDocuments = [second];
		state.events.get("close")!(first);
		await flush();
		expect(hasBackup()).toBe(true);
		expect(state.settings.globalLanguage["editor.wordWrap"]).toBe("on");

		state.activeEditor = editor(second);
		await state.commands.get("textToolkit.plainText.toggle")!();
		expect(hasBackup()).toBe(false);
		expect(state.settings.globalLanguage["editor.wordWrap"]).toBeUndefined();
	});
});
