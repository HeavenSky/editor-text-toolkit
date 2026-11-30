import { expect, it, vi } from "vitest";
const config = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("vscode", () => ({ workspace: { getConfiguration: () => config } }));

import { getCopyPathConfig } from "../src/shared/config";

it.each([
	["unknown", "absolute"],
	[null, "absolute"],
	["relative", "relative"],
	["tilde", "tilde"],
	["fileName", "fileName"],
])("复制路径配置 %s 解析为 %s", (value, expected) => {
	config.get.mockImplementation((key, fallback) => (key === "pathStyle" ? value : fallback));
	expect(getCopyPathConfig().pathStyle).toBe(expected);
});
