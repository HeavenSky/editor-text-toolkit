import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { PLAIN_TEXT_LANGUAGE_ID } from "./core";
import { overrideStorage, processIsAlive, type StoredEntry } from "./settingsStorage";

const STORAGE_KEY = "textToolkit.plainText.previousOverrides";
/** 无工作区窗口的备份作用域: 用户级设置被同一配置的全部窗口共享. */
const USER_SCOPE = "";
const UNIDENTIFIED_WORKSPACE_SCOPE = "legacy-workspace-without-id";

interface LegacyEntry {
	target: vscode.ConfigurationTarget;
	values: Record<string, unknown>;
}

const owners = new WeakMap<vscode.ExtensionContext, string>();
const prompted = new WeakMap<vscode.ExtensionContext, Set<string>>();

function ownerId(context: vscode.ExtensionContext): string {
	let owner = owners.get(context);
	if (!owner) {
		owner = randomUUID();
		owners.set(context, owner);
	}
	return owner;
}

export interface ApplyResult {
	applied: number;
	failed: string[];
}

function plainTextConfiguration(): vscode.WorkspaceConfiguration {
	return vscode.workspace.getConfiguration(undefined, { languageId: PLAIN_TEXT_LANGUAGE_ID });
}

function readScopedValue(
	configuration: vscode.WorkspaceConfiguration,
	key: string,
	target: vscode.ConfigurationTarget
): unknown {
	const inspected = configuration.inspect(key);
	if (!inspected) {
		return undefined;
	}
	return target === vscode.ConfigurationTarget.Workspace
		? inspected.workspaceLanguageValue
		: inspected.globalLanguageValue;
}

function stillOwned(entry: StoredEntry, key: string, current: unknown): boolean {
	return [entry.written, entry.writing].some(
		values => values && Object.hasOwn(values, key) && isDeepStrictEqual(values[key], current)
	);
}

/**
 * 备份所属作用域: .code-workspace 文件或多根工作区的首个文件夹; 无工作区窗口共用 USER_SCOPE.
 * 与写入目标一致 —— 有工作区时覆盖写进 Workspace(工作区文件/文件夹设置), 否则写进用户设置.
 */
function workspaceScopeId(): string {
	if (!vscode.workspace.workspaceFolders?.length) return USER_SCOPE;
	if (vscode.workspace.workspaceFile) {
		return vscode.workspace.workspaceFile.toString();
	}
	const folder = vscode.workspace.workspaceFolders?.[0];
	return folder ? folder.uri.toString() : USER_SCOPE;
}

function storageFor(context: vscode.ExtensionContext, scope = workspaceScopeId()) {
	return overrideStorage(context.globalStorageUri.fsPath, scope);
}

function legacyEntry(context: vscode.ExtensionContext, scope: string): LegacyEntry | undefined {
	const stored = context.globalState.get<LegacyEntry | Record<string, LegacyEntry>>(STORAGE_KEY);
	if (!stored) return undefined;
	if (typeof stored.target === "number") {
		return scope === USER_SCOPE && stored.target === vscode.ConfigurationTarget.Global
			? (stored as LegacyEntry)
			: undefined;
	}
	return (stored as Record<string, LegacyEntry>)[scope];
}

function readEntry(
	context: vscode.ExtensionContext,
	scope: string,
	entry = storageFor(context, scope).read()
): StoredEntry | undefined {
	if (entry !== undefined) return entry ?? undefined;
	const legacy = legacyEntry(context, scope);
	return legacy ? { ...legacy, values: { ...legacy.values }, owners: {} } : undefined;
}

function unidentifiedStorage(context: vscode.ExtensionContext) {
	return overrideStorage<LegacyEntry>(
		context.globalStorageUri.fsPath,
		UNIDENTIFIED_WORKSPACE_SCOPE
	);
}

function unidentifiedMemento(context: vscode.ExtensionContext): LegacyEntry | undefined {
	const entry = context.globalState.get<LegacyEntry>(STORAGE_KEY);
	return entry?.target === vscode.ConfigurationTarget.Workspace ? entry : undefined;
}

function readUnidentified(context: vscode.ExtensionContext): LegacyEntry | undefined {
	const entry = unidentifiedStorage(context).read();
	return entry === undefined ? unidentifiedMemento(context) : (entry ?? undefined);
}

function legacyKeys(entry: StoredEntry | undefined): string[] {
	if (!entry) return [];
	return entry.written === undefined
		? Object.keys(entry.values)
		: (entry.legacyKeys ?? []).filter(key => Object.hasOwn(entry.values, key));
}

function forgetKey(entry: StoredEntry, key: string): void {
	delete entry.values[key];
	if (entry.written) delete entry.written[key];
	if (entry.writing) delete entry.writing[key];
	if (entry.legacyKeys)
		entry.legacyKeys = entry.legacyKeys.filter(candidate => candidate !== key);
}

interface LegacyRecovery extends LegacyEntry {
	sourceScope: string;
}

function recoveryFor(
	context: vscode.ExtensionContext,
	scope: string,
	entry: StoredEntry | undefined
): LegacyRecovery | undefined {
	if (entry && Object.values(entry.owners).some(processIsAlive)) return undefined;
	const keys = legacyKeys(entry);
	if (entry && keys.length) {
		const values = Object.fromEntries(keys.map(key => [key, entry.values[key]]));
		return { sourceScope: scope, target: entry.target, values };
	}
	if (scope === USER_SCOPE || (entry && Object.keys(entry.values).length)) return undefined;
	const unidentified = readUnidentified(context);
	return unidentified
		? { ...unidentified, sourceScope: UNIDENTIFIED_WORKSPACE_SCOPE }
		: undefined;
}

function snapshotValues(recovery: LegacyRecovery): Record<string, unknown> {
	const configuration = plainTextConfiguration();
	return structuredClone(
		Object.fromEntries(
			Object.keys(recovery.values).map(key => [
				key,
				readScopedValue(configuration, key, recovery.target),
			])
		)
	);
}

function notifyRecoveryDrift(): void {
	void vscode.window.showWarningMessage(
		vscode.l10n.t(
			"Plain text settings or the backup changed while the prompt was open. Open a new window to review any remaining backup."
		)
	);
}

async function finishLegacyRecovery(
	context: vscode.ExtensionContext,
	scope: string,
	recovery: LegacyRecovery,
	snapshot: Record<string, unknown>,
	restore: boolean
): Promise<boolean> {
	const storage = storageFor(context, scope);
	return storage.exclusive(async () => {
		const entry = readEntry(context, scope);
		if (
			scope !== workspaceScopeId() ||
			!isDeepStrictEqual(recovery, recoveryFor(context, scope, entry)) ||
			(restore && !isDeepStrictEqual(snapshot, snapshotValues(recovery)))
		) {
			notifyRecoveryDrift();
			return false;
		}

		const remaining = { ...recovery.values };
		let drifted = false;
		let failed = false;
		for (const [key, value] of Object.entries(recovery.values)) {
			if (restore) {
				const configuration = plainTextConfiguration();
				const current = readScopedValue(configuration, key, recovery.target);
				if (scope !== workspaceScopeId() || !isDeepStrictEqual(current, snapshot[key])) {
					drifted = true;
					continue;
				}
				const previous = value === null ? undefined : value;
				if (!isDeepStrictEqual(current, previous)) {
					try {
						await configuration.update(key, previous, recovery.target, true);
					} catch (error) {
						if (!failed) reportError(error);
						failed = true;
						continue;
					}
				}
			}
			delete remaining[key];
			if (recovery.sourceScope === scope && entry) forgetKey(entry, key);
		}

		if (recovery.sourceScope === UNIDENTIFIED_WORKSPACE_SCOPE) {
			const store = unidentifiedStorage(context);
			store.save(
				Object.keys(remaining).length
					? { target: recovery.target, values: remaining }
					: null
			);
		} else if (entry) {
			storage.save(Object.keys(entry.values).length ? entry : null);
		}
		if (drifted) notifyRecoveryDrift();
		return !drifted && !failed;
	});
}

function offerLegacyRecovery(
	context: vscode.ExtensionContext,
	scope: string,
	recovery: LegacyRecovery | undefined
): void {
	if (!recovery) return;
	const shown = prompted.get(context) ?? new Set<string>();
	prompted.set(context, shown);
	const { sourceScope } = recovery;
	if (shown.has(sourceScope)) return;
	const claim = storageFor(context, `legacy-settings-prompt:${sourceScope}`);
	const storage = storageFor(context, scope);
	// 提示持有独立的锁, 等待用户期间设置恢复与文档切换仍可继续.
	void claim
		.tryExclusive(async () => {
			const pending = await storage.exclusive(async () => {
				if (shown.has(sourceScope) || scope !== workspaceScopeId()) return undefined;
				const current = recoveryFor(context, scope, readEntry(context, scope));
				if (current?.sourceScope !== sourceScope) return undefined;
				return { recovery: structuredClone(current), snapshot: snapshotValues(current) };
			});
			if (!pending) return;
			shown.add(sourceScope);
			const unidentified = sourceScope === UNIDENTIFIED_WORKSPACE_SCOPE;
			const keep = vscode.l10n.t("Keep Current Settings");
			const restore = unidentified
				? vscode.l10n.t("Restore Backup to This Workspace")
				: vscode.l10n.t("Restore Backup");
			const message = unidentified
				? vscode.l10n.t(
						"An older plain text settings backup has no workspace identity. Restore it only in the original workspace. Keeping current settings discards the backup."
					)
				: vscode.l10n.t(
						"An older plain text settings backup is available. Restoring it replaces the affected values in {0}. Keeping current settings discards the backup.",
						pending.recovery.target === vscode.ConfigurationTarget.Global
							? vscode.l10n.t("User settings")
							: vscode.l10n.t("Workspace settings")
					);
			const choice = await vscode.window.showWarningMessage(message, keep, restore);
			if (choice !== restore && choice !== keep) return;
			if (
				await finishLegacyRecovery(
					context,
					scope,
					pending.recovery,
					pending.snapshot,
					choice === restore
				)
			) {
				const next = await storage.exclusive(async () =>
					recoveryFor(context, scope, readEntry(context, scope))
				);
				offerLegacyRecovery(context, scope, next);
			}
		})
		.catch(reportError);
}

function reportError(error: unknown): void {
	console.error("[Text Toolkit] plain text settings:", error);
	void vscode.window.showErrorMessage(
		vscode.l10n.t("Plain text settings could not be updated. The backup has been retained.")
	);
}

/** 当前作用域是否留有未还原的备份. */
export function isApplied(context: vscode.ExtensionContext): boolean {
	try {
		return readEntry(context, workspaceScopeId()) !== undefined;
	} catch (error) {
		reportError(error);
		return false;
	}
}

/**
 * 把生效后的覆盖表以 `[plaintext]` 语言作用域写入设置, 并记录原值以便还原.
 * 逐键 try/catch: 不同 VS Code 版本对"哪些设置可按语言覆盖"的判定不同,
 * 单个键不被接受时不应让整个操作失败.
 */
export async function applyOverrides(
	context: vscode.ExtensionContext,
	overrides: Readonly<Record<string, unknown>>
): Promise<ApplyResult> {
	const target =
		vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0
			? vscode.ConfigurationTarget.Workspace
			: vscode.ConfigurationTarget.Global;

	const scope = workspaceScopeId();
	const storage = storageFor(context, scope);
	try {
		const { applied, failed, recovery } = await storage.exclusive(async () => {
			const previous = readEntry(context, scope);
			if (legacyKeys(previous).length || readUnidentified(context)) {
				return {
					applied: 0,
					failed: Object.keys(overrides),
					recovery: recoveryFor(context, scope, previous),
				};
			}
			const entry = previous ?? { target, values: {}, owners: {}, written: {} };
			const written = (entry.written ??= {});
			const writing = (entry.writing ??= {});
			entry.owners[ownerId(context)] = process.pid;
			const failed: string[] = [];
			let applied = 0;
			for (const [key, value] of Object.entries(overrides)) {
				try {
					const configuration = plainTextConfiguration();
					const current = readScopedValue(configuration, key, target) ?? null;
					if (
						(Object.hasOwn(written, key) || Object.hasOwn(writing, key)) &&
						!stillOwned(entry, key, current)
					) {
						failed.push(key);
						continue;
					}
					if (!Object.hasOwn(entry.values, key)) entry.values[key] = current;
					if (Object.hasOwn(writing, key) && isDeepStrictEqual(current, writing[key]))
						written[key] = writing[key];
					writing[key] = value ?? null;
					try {
						// 在设置写入前记录目标值, 便于宿主在两步之间退出时恢复.
						storage.save(entry);
						await configuration.update(key, value, target, true);
					} catch (error) {
						delete writing[key];
						storage.save(entry);
						throw error;
					}
					written[key] = value ?? null;
					delete writing[key];
					storage.save(entry);
					applied++;
				} catch {
					failed.push(key);
				}
			}
			return { applied, failed };
		});
		offerLegacyRecovery(context, scope, recovery);
		return { applied, failed };
	} catch (error) {
		reportError(error);
		return { applied: 0, failed: Object.keys(overrides) };
	}
}

/** 还原当前作用域的备份; 原值为 null(当时未设置)时移除该覆盖. 其他作用域的备份不受影响. */
export async function restoreOverrides(
	context: vscode.ExtensionContext,
	releaseOwner = true
): Promise<number> {
	const scope = workspaceScopeId();
	const storage = storageFor(context, scope);
	try {
		const { restored, recovery } = await storage.exclusive(async () => {
			const persisted = storage.read();
			const entry = readEntry(context, scope, persisted);
			if (!entry) return { restored: 0, recovery: recoveryFor(context, scope, undefined) };
			if (releaseOwner) delete entry.owners[ownerId(context)];
			for (const [owner, pid] of Object.entries(entry.owners)) {
				if (!processIsAlive(pid)) delete entry.owners[owner];
			}
			if (Object.keys(entry.owners).length > 0) {
				storage.save(entry);
				return { restored: 0 };
			}
			const unverified = new Set(legacyKeys(entry));
			let restored = 0;
			for (const [key, value] of Object.entries(entry.values)) {
				try {
					const configuration = plainTextConfiguration();
					const current = readScopedValue(configuration, key, entry.target) ?? null;
					const matchesWrite = stillOwned(entry, key, current);
					if (!matchesWrite && unverified.has(key)) continue;
					if (matchesWrite && !isDeepStrictEqual(current, value)) {
						await configuration.update(
							key,
							value === null ? undefined : value,
							entry.target,
							true
						);
						restored++;
					}
					forgetKey(entry, key);
				} catch {
					// 保留失败键供下次恢复, 不把暂时写入失败当成已恢复.
				}
			}
			const pending = Object.keys(entry.values).length ? entry : undefined;
			if (persisted !== undefined || !pending) storage.save(pending ?? null);
			return { restored, recovery: recoveryFor(context, scope, pending) };
		});
		offerLegacyRecovery(context, scope, recovery);
		return restored;
	} catch (error) {
		reportError(error);
		return 0;
	}
}
