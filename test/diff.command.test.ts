import { beforeEach, expect, it, vi } from "vitest";
import type * as vscode from "vscode";

const host = vi.hoisted(() => {
	class Uri {
		constructor(
			public scheme: string,
			public path: string,
			public authority = ""
		) {}
		toString() {
			return `${this.scheme}://${this.authority}${this.path}`;
		}
		static from(parts: { scheme: string; path: string; authority?: string }) {
			return new Uri(parts.scheme, parts.path, parts.authority);
		}
		static parse(text: string) {
			const match = /^(\w[\w-]*):\/\/([^/]*)(\/.*)$/.exec(text)!;
			return new Uri(match[1], match[3], match[2]);
		}
		static joinPath(base: Uri, ...segments: string[]) {
			return new Uri(base.scheme, [base.path, ...segments].join("/"), base.authority);
		}
	}
	class TabInputTextDiff {
		constructor(
			public original: Uri,
			public modified: Uri
		) {}
	}
	class FileSystemError extends Error {
		constructor(public code: string) {
			super(code);
		}
	}
	const doc = (name: string) => ({
		uri: new Uri("file", `/workspace/${name}`),
		getText: () => name,
	});
	const editor = (name: string) => ({ document: doc(name), selections: [] });
	const group = {
		viewColumn: 1,
		activeTab: undefined as
			| { input: TabInputTextDiff; group: { viewColumn: number } }
			| undefined,
	};
	return {
		Uri,
		TabInputTextDiff,
		FileSystemError,
		editor,
		group,
		active: editor("left.txt"),
		rules: [] as unknown[],
		registered: new Map<string, () => unknown>(),
		showError: vi.fn(),
		showStatus: vi.fn(),
		execute: vi.fn(),
		writeFile: vi.fn(),
		remove: vi.fn(),
	};
});

vi.mock("vscode", () => ({
	Uri: host.Uri,
	TabInputTextDiff: host.TabInputTextDiff,
	TabInputText: class {},
	FileSystemError: host.FileSystemError,
	EventEmitter: class {
		event = vi.fn();
		fire() {}
		dispose() {}
	},
	StatusBarAlignment: { Right: 1 },
	env: { clipboard: { readText: async () => "clipboard" } },
	workspace: {
		fs: {
			isWritableFileSystem: () => true,
			createDirectory: async () => {},
			writeFile: host.writeFile,
			delete: host.remove,
		},
		textDocuments: [],
		registerTextDocumentContentProvider: vi.fn(),
		onDidChangeConfiguration: vi.fn(),
	},
	window: {
		get activeTextEditor() {
			return host.active;
		},
		tabGroups: {
			activeTabGroup: host.group,
			all: [],
			onDidChangeTabs: vi.fn(),
			close: vi.fn(),
		},
		createStatusBarItem: () => ({ show() {}, hide() {} }),
		setStatusBarMessage: host.showStatus,
		showErrorMessage: host.showError,
	},
	commands: {
		executeCommand: host.execute,
		registerCommand: (command: string, call: () => unknown) =>
			host.registered.set(command, call),
	},
	l10n: { t: (key: string) => key },
}));

vi.mock("../src/shared/config", () => ({
	getDiffConfig: () => ({ clipboardSide: "left", normalizationRules: host.rules }),
}));

import { registerDiffFeature } from "../src/features/diff/command";

const call = (name: string) => host.registered.get(`textToolkit.diff.${name}`)!();

beforeEach(() => {
	host.group.activeTab = undefined;
	host.active = host.editor("left.txt");
	host.rules = [];
	host.execute.mockReset().mockImplementation(async (command, original, modified) => {
		if (command === "vscode.diff") {
			host.group.activeTab = {
				input: new host.TabInputTextDiff(original, modified),
				group: host.group,
			};
		}
	});
	host.showError.mockClear();
	host.showStatus.mockClear();
	host.writeFile.mockReset().mockResolvedValue(undefined);
	host.remove.mockReset().mockResolvedValue(undefined);
	registerDiffFeature({
		subscriptions: [],
		globalStorageUri: new host.Uri("file", "/storage"),
	} as unknown as vscode.ExtensionContext);
});

it("原生可编辑比较的标题使用原样比较标记", async () => {
	host.rules = [{ match: "txt", replaceWith: "text" }];
	await call("markSelection");
	host.active = host.editor("right.txt");
	await call("compareWithMarked");
	await call("editableCopy");
	const edits = host.execute.mock.calls.filter(([command]) => command === "vscode.diff");
	expect(edits[0][3]).toContain("~");
	expect(edits[1][3]).toBe("✎ left.txt ↔ right.txt");
	expect(edits[1].slice(1, 3).map(uri => uri.scheme)).toEqual(["file", "file"]);
});

it("等待两侧写入结束再回滚本轮失败副本", async () => {
	await call("compareWithClipboard");
	let finish!: () => void;
	host.writeFile.mockRejectedValueOnce(new Error("quota")).mockImplementationOnce(
		() =>
			new Promise<void>(resolve => {
				finish = resolve;
			})
	);
	const result = call("editableCopy");
	await vi.waitFor(() => expect(host.writeFile).toHaveBeenCalledTimes(2));
	expect(host.remove).not.toHaveBeenCalled();
	finish();
	await result;
	const [directory] = host.remove.mock.calls[0];
	expect(directory.path).toMatch(/^\/storage\/compare\/[^/]+\.copy[\da-f-]+$/);
	expect(host.showError).toHaveBeenCalledWith("Could not create both comparison copies.");
	expect(host.execute.mock.calls.filter(([command]) => command === "vscode.diff")).toHaveLength(
		1
	);
});

it("比较副本目录缺失视为已清理, 权限失败显示错误", async () => {
	host.remove.mockRejectedValueOnce(new host.FileSystemError("FileNotFound"));
	await call("cleanUpCopies");
	expect(host.showStatus).toHaveBeenCalledWith("Comparison copies cleaned up.", 2000);
	host.showStatus.mockClear();
	host.remove.mockRejectedValueOnce(new host.FileSystemError("NoPermissions"));
	await call("cleanUpCopies");
	expect(host.showStatus).not.toHaveBeenCalled();
	expect(host.showError).toHaveBeenCalledOnce();
});
