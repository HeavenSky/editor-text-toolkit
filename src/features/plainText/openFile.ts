import * as vscode from "vscode";
import {
	PLAIN_TEXT_LANGUAGE_ID,
	planTemporaryAssociations,
	toFileAssociationPattern,
} from "./core";
import { overrideStorage } from "./settingsStorage";

/**
 * 以纯文本模式打开文件, 且不惊动语言扩展.
 *
 * 背景: 文本模型一建好, VS Code 就按它的语言触发 `onLanguage:<id>` 激活事件, 于是打开一个
 * 大 `.ts` 文件会拉起 TypeScript 扩展, 后者加载整个项目并抓取 types —— 这段时间编辑器一直卡在
 * "Activating Extensions...", 文件迟迟不显示. 建好模型之后再 `setTextDocumentLanguage`
 * 已经晚了, 语言必须在模型诞生那一刻就是 plaintext.
 *
 * 做法: 打开前临时往用户设置里写一条只匹配该文件的 `files.associations`, 打开后立刻把语言钉死
 * (钉死之前撤销关联的话, 模型会跳回原语言, 语言扩展照样被激活), 然后撤销这条临时关联.
 * 中途崩溃留下的残条目在下次激活时清理.
 */

const ASSOCIATIONS_SECTION = "files";
const ASSOCIATIONS_KEY = "associations";
/** 临时关联写在用户级: 工作区级会去改仓库里的 `.vscode/settings.json`. */
const ASSOCIATIONS_TARGET = vscode.ConfigurationTarget.Global;
const PENDING_ASSOCIATIONS_KEY = "textToolkit.plainText.pendingAssociations";

function associationStorage(context: vscode.ExtensionContext) {
	return overrideStorage<string[]>(context.globalStorageUri.fsPath, PENDING_ASSOCIATIONS_KEY);
}

type AssociationStorage = ReturnType<typeof associationStorage>;
const needsLanguageDetection = new WeakSet<vscode.TextDocument>();

export interface PlainTextOpenResult {
	uri: vscode.Uri;
	/** 打开失败时为 undefined. */
	document?: vscode.TextDocument;
	/** null 表示打开时抑制了语言关联, 需要由 VS Code 重新识别. */
	originalLanguageId?: string | null;
	tooLarge?: boolean;
}

function associationsConfiguration(): vscode.WorkspaceConfiguration {
	return vscode.workspace.getConfiguration(ASSOCIATIONS_SECTION);
}

function readGlobalAssociations(): Record<string, string> | undefined {
	return associationsConfiguration().inspect<Record<string, string>>(ASSOCIATIONS_KEY)
		?.globalValue;
}

/** 返回本次实际新增的 pattern; 用户已有的同名关联保持原样, 撤销时也只处理返回值. */
async function addAssociations(
	storage: AssociationStorage,
	patterns: readonly string[]
): Promise<string[]> {
	const { next, added } = planTemporaryAssociations(readGlobalAssociations(), patterns);
	if (added.length === 0) {
		return added;
	}
	storage.save(added);
	await associationsConfiguration().update(ASSOCIATIONS_KEY, next, ASSOCIATIONS_TARGET);
	return added;
}

/** 只摘掉自己写进去的键; 全部摘完后若对象已空则整条设置移除, 不留 `"files.associations": {}`. */
async function removeAssociations(
	storage: AssociationStorage,
	patterns: readonly string[]
): Promise<void> {
	const current = readGlobalAssociations();
	if (current) {
		const next: Record<string, string> = { ...current };
		let changed = false;
		for (const pattern of patterns) {
			if (next[pattern] === PLAIN_TEXT_LANGUAGE_ID) {
				delete next[pattern];
				changed = true;
			}
		}
		if (changed) {
			await associationsConfiguration().update(
				ASSOCIATIONS_KEY,
				Object.keys(next).length > 0 ? next : undefined,
				ASSOCIATIONS_TARGET
			);
		}
	}

	storage.save([]);
}

async function recoverAssociations(
	context: vscode.ExtensionContext,
	storage: AssociationStorage
): Promise<void> {
	const current = storage.read();
	const pending = current ?? context.globalState.get<string[]>(PENDING_ASSOCIATIONS_KEY, []);
	if (pending.length > 0) await removeAssociations(storage, pending);
}

/** 上次会话异常结束时可能留下临时关联, 激活时清掉. */
export async function cleanUpPendingAssociations(context: vscode.ExtensionContext): Promise<void> {
	const storage = associationStorage(context);
	try {
		await storage.exclusive(() => recoverAssociations(context, storage));
	} catch {
		/* 设置暂时不可写时下次激活再试 */
	}
}

function findOpenDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
	const key = uri.toString();
	return vscode.workspace.textDocuments.find(document => document.uri.toString() === key);
}

function openedResult(uri: vscode.Uri, document: vscode.TextDocument): PlainTextOpenResult {
	return {
		uri,
		document,
		originalLanguageId:
			document.languageId === PLAIN_TEXT_LANGUAGE_ID && needsLanguageDetection.has(document)
				? null
				: document.languageId,
	};
}

async function openPlainly(uri: vscode.Uri): Promise<PlainTextOpenResult> {
	try {
		const document = await vscode.workspace.openTextDocument(uri);
		return openedResult(uri, document);
	} catch (error) {
		return { uri, tooLarge: cannotSynchronize(error) };
	}
}

function cannotSynchronize(error: unknown): boolean {
	return error instanceof Error && /cannot be synchronized with extensions/i.test(error.message);
}

/**
 * 批量打开. 多选时只写一次设置: 一次性挂上全部临时关联, 打开并钉死语言后再一次性撤销.
 * `suppressLanguageActivation` 为 false 时退化成普通打开.
 */
export async function openDocumentsAsPlainText(
	context: vscode.ExtensionContext,
	uris: readonly vscode.Uri[],
	suppressLanguageActivation: boolean
): Promise<PlainTextOpenResult[]> {
	const results = new Map<string, PlainTextOpenResult>();
	const order: string[] = [];
	const viaAssociation: { uri: vscode.Uri; pattern: string }[] = [];

	for (const uri of uris) {
		const key = uri.toString();
		if (order.includes(key)) {
			continue;
		}
		order.push(key);
		const opened = findOpenDocument(uri);
		if (opened) {
			// 已经打开过: 模型早就建好, 语言扩展也早已被激活, 临时关联毫无意义.
			results.set(key, openedResult(uri, opened));
			continue;
		}
		const pattern = suppressLanguageActivation
			? toFileAssociationPattern(uri.fsPath)
			: undefined;
		if (pattern) {
			viaAssociation.push({ uri, pattern });
		} else {
			results.set(key, await openPlainly(uri));
		}
	}

	if (viaAssociation.length > 0) {
		const storage = associationStorage(context);
		try {
			await storage.exclusive(async () => {
				await recoverAssociations(context, storage);
				const unopened = viaAssociation.filter(({ uri }) => {
					const document = findOpenDocument(uri);
					if (!document) return true;
					results.set(uri.toString(), openedResult(uri, document));
					return false;
				});
				try {
					const added = new Set(
						await addAssociations(
							storage,
							unopened.map(target => target.pattern)
						)
					);
					for (const { uri, pattern } of unopened) {
						const result = await openPlainly(uri);
						if (
							added.has(pattern) &&
							result.document?.languageId === PLAIN_TEXT_LANGUAGE_ID
						) {
							result.document = await vscode.languages.setTextDocumentLanguage(
								result.document,
								PLAIN_TEXT_LANGUAGE_ID
							);
							needsLanguageDetection.add(result.document);
							result.originalLanguageId = null;
						}
						results.set(uri.toString(), result);
					}
				} finally {
					await recoverAssociations(context, storage);
				}
			});
		} catch {
			for (const { uri } of viaAssociation) {
				if (!results.has(uri.toString()))
					results.set(uri.toString(), await openPlainly(uri));
			}
		}
	}

	return order
		.map(key => results.get(key))
		.filter((result): result is PlainTextOpenResult => result !== undefined);
}
