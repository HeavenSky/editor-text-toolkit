const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const printableAscii = /^[\x20-\x7e]*$/;
const emoji = /\p{Emoji_Presentation}|\uFE0F|\u20E3/u;

function isFullWidth(codePoint: number): boolean {
	return (
		(codePoint >= 0x1100 && codePoint <= 0x115f) ||
		(codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f) ||
		(codePoint >= 0xa960 && codePoint <= 0xa97c) ||
		(codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
		(codePoint >= 0xf900 && codePoint <= 0xfaff) ||
		(codePoint >= 0xfe10 && codePoint <= 0xfe6b) ||
		(codePoint >= 0xff01 && codePoint <= 0xff60) ||
		(codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
		(codePoint >= 0x1b000 && codePoint <= 0x1b2ff) ||
		(codePoint >= 0x20000 && codePoint <= 0x3fffd)
	);
}

export function trimStart(value: string): string {
	return value.replace(/^\s+([^\s].*)/, "$1");
}

export function trimStartButOne(value: string): string {
	return value.replace(/^\s+([^\s].*)/, " $1");
}

export function trimEnd(value: string): string {
	return value.replace(/(.*[^\s])\s+$/, "$1");
}

export function trimEndButOne(value: string): string {
	return value.replace(/(.*[^\s])\s+$/, "$1 ");
}

export function trimButOne(value: string): string {
	return trimEndButOne(trimStartButOne(value));
}

/**
 * tab 从当前可视列推进到下一个制表位, 宽度取决于所在位置而非固定 tabSize 列;
 * 按列宽而非字符数计算才能对齐含 tab 的行. part 不从行首起时(多列对齐的后续 part),
 * 实际起始列经 startColumn 传入, 全角和 emoji 字素占两列.
 */
export function tabAwareLength(value: string, tabSize: number, startColumn = 0): number {
	if (printableAscii.test(value)) return value.length;
	let column = startColumn;
	for (const { segment } of graphemes.segment(value)) {
		if (segment === "\t") column += tabSize - (column % tabSize);
		else column += isFullWidth(segment.codePointAt(0)!) || emoji.test(segment) ? 2 : 1;
	}
	return column - startColumn;
}

export function checkedRegex(input: string): RegExp | undefined {
	try {
		return new RegExp(input, "g");
	} catch {
		return undefined;
	}
}
