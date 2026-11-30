import { expect, it } from "vitest";
import type { SelectionInfo } from "../src/features/diff/core";
import { DiffRegistry } from "../src/features/diff/registry";

const info: SelectionInfo = { text: "fixture", baseName: "a.txt", rangeLabel: "1" };

it("已打开的比较独立于八条未引用历史, 关闭后才进入淘汰范围", () => {
	const registry = new DiffRegistry();
	const create = () =>
		registry.createSession(info, info, id => [`${id}/left`, `${id}/right`]).sessionId;
	const opened = create();
	const closed = create();
	for (let index = 0; index < 8; index++) create();
	registry.evictUnused(new Set([opened]));
	expect(registry.getSlot(opened, "left")).toBe(info);
	expect(registry.issuedUris.has(`${opened}/right`)).toBe(true);
	expect(registry.getSlot(closed, "left")).toBeUndefined();
	registry.evictUnused(new Set());
	expect(registry.getSlot(opened, "left")).toBeUndefined();
	expect(registry.issuedUris.size).toBe(16);
});
