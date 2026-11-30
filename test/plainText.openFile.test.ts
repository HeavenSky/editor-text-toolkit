import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as vscode from "vscode";

const host = vi.hoisted(() => ({
	associations: {} as Record<string, string>,
	open: vi.fn(),
	writes: [] as (Record<string, string> | undefined)[],
}));

vi.mock("vscode", () => ({
	ConfigurationTarget: { Global: 1 },
	workspace: {
		textDocuments: [],
		openTextDocument: host.open,
		getConfiguration: () => ({
			inspect: () => ({ globalValue: host.associations }),
			update: async (_key: string, value: Record<string, string> | undefined) => {
				host.associations = value ?? {};
				host.writes.push(value);
			},
		}),
	},
	languages: {
		setTextDocumentLanguage: async (document: { languageId: string }, languageId: string) => {
			document.languageId = languageId;
			return document;
		},
	},
}));

import {
	cleanUpPendingAssociations,
	openDocumentsAsPlainText,
} from "../src/features/plainText/openFile";

let root: string;
const file = (fsPath: string) => ({ fsPath, toString: () => `file://${fsPath}` }) as vscode.Uri;
const windowContext = (pending: string[] = []) =>
	({
		globalStorageUri: { fsPath: root },
		globalState: {
			get: (_key: string, fallback: unknown) => (pending.length > 0 ? pending : fallback),
		},
	}) as vscode.ExtensionContext;

beforeEach(() => {
	const cache = resolve(".ai-ctx/cache/plain-text-tests");
	mkdirSync(cache, { recursive: true });
	root = mkdtempSync(join(cache, "open-file-"));
	host.open.mockReset();
	host.associations = { "*.log": "log" };
	host.writes.length = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("独立窗口并行打开以及启动清理共用用户级关联锁", async () => {
	const a = file("/workspace/a.ts");
	const b = file("/workspace/b.ts");
	let entered!: () => void;
	let resume!: () => void;
	const opening = new Promise<void>(resolve => {
		entered = resolve;
	});
	const resumeOpening = new Promise<void>(resolve => {
		resume = resolve;
	});
	host.open.mockImplementation(async (uri: vscode.Uri) => {
		if (uri === a) {
			entered();
			await resumeOpening;
		}
		expect(host.associations[uri.fsPath]).toBe("plaintext");
		return { uri, languageId: "plaintext" };
	});
	const first = openDocumentsAsPlainText(windowContext(), [a], true);
	await opening;
	const startup = cleanUpPendingAssociations(windowContext());
	const second = openDocumentsAsPlainText(windowContext(), [b], true);
	expect(host.associations).toEqual({ "*.log": "log", [a.fsPath]: "plaintext" });
	resume();
	const [left, right] = await Promise.all([first, second, startup]);
	expect(left[0].originalLanguageId).toBeNull();
	expect(right[0].originalLanguageId).toBeNull();
	expect(host.writes).toEqual([
		{ "*.log": "log", [a.fsPath]: "plaintext" },
		{ "*.log": "log" },
		{ "*.log": "log", [b.fsPath]: "plaintext" },
		{ "*.log": "log" },
	]);
});

it("启动清理迁移旧日志, 旧窗口缓存不会重新删除现有用户关联", async () => {
	const leftover = "/workspace/interrupted.ts";
	host.associations[leftover] = "plaintext";
	await cleanUpPendingAssociations(windowContext([leftover]));
	expect(host.associations).not.toHaveProperty(leftover);
	host.associations[leftover] = "plaintext";
	await cleanUpPendingAssociations(windowContext([leftover]));
	expect(host.associations[leftover]).toBe("plaintext");
});
