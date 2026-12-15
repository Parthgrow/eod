import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory stand-in for the few KV commands the highlights store uses.
const { zsets, sets } = vi.hoisted(() => ({
  zsets: new Map<string, Map<string, number>>(),
  sets: new Map<string, Set<string>>(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@vercel/kv", () => {
  const zset = (key: string) => {
    if (!zsets.has(key)) zsets.set(key, new Map());
    return zsets.get(key)!;
  };
  return {
    kv: {
      async zrange(key: string, start: number, stop: number) {
        const ids = [...zset(key).entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([id]) => id);
        return ids.slice(start, stop === -1 ? undefined : stop + 1);
      },
      async zadd(key: string, { score, member }: { score: number; member: string }) {
        const z = zset(key);
        const added = z.has(member) ? 0 : 1;
        z.set(member, score);
        return added;
      },
      async zrem(key: string, ...members: string[]) {
        const z = zset(key);
        return members.filter((m) => z.delete(m)).length;
      },
      async zcard(key: string) {
        return zset(key).size;
      },
      async smismember(key: string, members: string[]) {
        const s = sets.get(key) ?? new Set();
        return members.map((m) => (s.has(m) ? 1 : 0));
      },
    },
  };
});

vi.mock("@/lib/tickets-store", () => ({
  ticketExists: async (orgId: string, boardId: string, id: string) =>
    sets.get(`org:${orgId}:board:${boardId}:tickets`)?.has(id) ?? false,
}));

import { listHighlights, setHighlight } from "@/lib/highlights-store";
import { HIGHLIGHT_LIMIT_MESSAGE, MAX_HIGHLIGHTS_PER_BOARD } from "@/lib/highlights";

const ORG = "o1";
const BOARD = "general";
const ticketIndex = () => sets.get(`org:${ORG}:board:${BOARD}:tickets`)!;

let clock = 0;
const on = (user: string, id: string) => setHighlight(ORG, BOARD, user, id, true);
const off = (user: string, id: string) => setHighlight(ORG, BOARD, user, id, false);

beforeEach(() => {
  zsets.clear();
  sets.clear();
  // 12 tickets on the board, t1…t12.
  sets.set(`org:${ORG}:board:${BOARD}:tickets`, new Set(Array.from({ length: 12 }, (_, i) => `t${i + 1}`)));
  // Distinct, increasing scores so "oldest first" is well defined.
  clock = 1_000;
  vi.spyOn(Date, "now").mockImplementation(() => ++clock);
});

describe("highlights", () => {
  it("highlights and unhighlights, oldest first", async () => {
    await on("u1", "t3");
    await on("u1", "t1");
    expect(await on("u1", "t2")).toEqual({ highlighted: ["t3", "t1", "t2"] });

    expect(await off("u1", "t1")).toEqual({ highlighted: ["t3", "t2"] });
    expect(await listHighlights(ORG, BOARD, "u1")).toEqual(["t3", "t2"]);
  });

  it("treats highlighting the same card twice as a no-op", async () => {
    await on("u1", "t1");
    await on("u1", "t2");
    expect(await on("u1", "t1")).toEqual({ highlighted: ["t1", "t2"] });
  });

  it("keeps each user's highlights separate", async () => {
    await on("u1", "t1");
    await on("u2", "t2");
    expect(await listHighlights(ORG, BOARD, "u1")).toEqual(["t1"]);
    expect(await listHighlights(ORG, BOARD, "u2")).toEqual(["t2"]);
  });

  it("returns null for a ticket that isn't on the board", async () => {
    expect(await on("u1", "nope")).toBeNull();
    expect(await listHighlights(ORG, BOARD, "u1")).toEqual([]);
  });

  it(`refuses an 11th highlight with a 409, and allows it after unticking one`, async () => {
    for (let i = 1; i <= MAX_HIGHLIGHTS_PER_BOARD; i++) await on("u1", `t${i}`);

    expect(await on("u1", "t11")).toEqual({ error: HIGHLIGHT_LIMIT_MESSAGE, status: 409 });
    expect(await listHighlights(ORG, BOARD, "u1")).toHaveLength(MAX_HIGHLIGHTS_PER_BOARD);

    await off("u1", "t4");
    const result = await on("u1", "t11");
    expect(result).toMatchObject({ highlighted: expect.arrayContaining(["t11"]) });
    expect(await listHighlights(ORG, BOARD, "u1")).not.toContain("t4");
  });

  it("never goes over the limit when two adds race for the last slot", async () => {
    for (let i = 1; i <= MAX_HIGHLIGHTS_PER_BOARD - 1; i++) await on("u1", `t${i}`);
    // Both start with 9 highlighted, so both pass the limit check before either adds.
    // If both then count 11, both take their add back (the user just ticks again):
    // the guarantee is "never more than 10", not "exactly one wins".
    const results = await Promise.all([on("u1", "t10"), on("u1", "t11")]);
    expect(results.some((r) => r && "error" in r && r.status === 409)).toBe(true);
    expect((await listHighlights(ORG, BOARD, "u1")).length).toBeLessThanOrEqual(MAX_HIGHLIGHTS_PER_BOARD);
  });

  it("prunes a deleted ticket so it doesn't hold a slot", async () => {
    for (let i = 1; i <= MAX_HIGHLIGHTS_PER_BOARD; i++) await on("u1", `t${i}`);
    ticketIndex().delete("t5"); // t5 is deleted from the board

    expect(await listHighlights(ORG, BOARD, "u1")).not.toContain("t5");
    expect(zsets.get(`org:${ORG}:board:${BOARD}:highlights:u1`)?.has("t5")).toBe(false);
    expect(await on("u1", "t11")).toMatchObject({ highlighted: expect.arrayContaining(["t11"]) });
  });
});
