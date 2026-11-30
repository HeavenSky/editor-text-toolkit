import type { DiffSlot, SelectionInfo } from "./core";

const MAX_UNUSED_SESSIONS = 8;

interface DiffSession {
	left: SelectionInfo;
	right: SelectionInfo;
	uris: string[];
}

/**
 * 比较状态的唯一持有者: 一个待比较的标记, 加上最近若干次比较的两侧内容.
 * 全部只在内存中, 不写 globalState —— 比较标记是瞬时意图, 持久化只会留下过期状态.
 */
export class DiffRegistry {
	/** 「标记待比较文本」命令存下的那一段, 供下一次「与标记比较」使用. */
	marked: SelectionInfo | null = null;

	private readonly sessions = new Map<string, DiffSession>();
	private readonly issued = new Set<string>();
	private counter = 0;
	private last: string | undefined;

	/**
	 * 建立一次比较. URI 的构造需要 sessionId, 而 sessionId 由本方法产出, 因此 uris 只能
	 * 以回调形式回填 —— 直接接收 uris 参数会形成循环依赖.
	 */
	createSession(
		left: SelectionInfo,
		right: SelectionInfo,
		buildUris: (sessionId: string) => string[]
	): { sessionId: string; uris: string[] } {
		this.counter += 1;
		const sessionId = `${Date.now().toString(36)}-${this.counter}`;
		const uris = buildUris(sessionId);

		this.sessions.set(sessionId, { left, right, uris });
		for (const uri of uris) {
			this.issued.add(uri);
		}
		this.last = sessionId;

		return { sessionId, uris };
	}

	evictUnused(inUse: ReadonlySet<string>): void {
		const unused = [...this.sessions].filter(([id]) => !inUse.has(id));
		for (const [id, session] of unused.slice(
			0,
			Math.max(0, unused.length - MAX_UNUSED_SESSIONS)
		)) {
			this.sessions.delete(id);
			for (const uri of session.uris) this.issued.delete(uri);
		}
	}

	getSlot(sessionId: string, slot: DiffSlot): SelectionInfo | undefined {
		return this.sessions.get(sessionId)?.[slot];
	}

	/**
	 * 某次比较发放的两个 URI. 供「在非 diff 编辑器上下文里做可编辑副本」时
	 * 回退到最近一次比较使用 —— 那种情况下拿不到活动 diff 标签页的两侧 URI.
	 */
	getUris(sessionId: string): readonly string[] | undefined {
		return this.sessions.get(sessionId)?.uris;
	}

	/** 最近一次比较, 供「交换两侧」使用; 已被淘汰时为 undefined. */
	get lastSessionId(): string | undefined {
		return this.last;
	}

	/** 当前仍然有效的全部虚拟文档 URI, 供内容提供器刷新用. */
	get issuedUris(): ReadonlySet<string> {
		return this.issued;
	}
}
