import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetReads, getJson, recall, remember, send, sendJson } from "@/lib/send-json";

afterEach(() => vi.unstubAllGlobals());
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

describe("sending", () => {
  it("a double click sends one request, and both callers read its answer", async () => {
    let done!: (r: Response) => void;
    const f = vi.fn(() => new Promise<Response>(r => { done = r; })); vi.stubGlobal("fetch", f);
    const a = sendJson("/x", { name: "أ" }, "POST"), b = sendJson("/x", { name: "أ" }, "POST");
    done(json({ id: 7 }));
    expect(await (await a).json()).toEqual({ id: 7 }); expect(await (await b).json()).toEqual({ id: 7 });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("a different record, or the same one again later, is a new request", async () => {
    vi.useFakeTimers();
    try {
      const f = vi.fn(async () => json({})); vi.stubGlobal("fetch", f);
      await Promise.all([sendJson("/x", { n: 1 }, "POST"), sendJson("/x", { n: 2 }, "POST"), sendJson("/x", { n: 1 }, "PUT")]);
      vi.advanceTimersByTime(2000);
      await sendJson("/x", { n: 1 }, "POST"); expect(f).toHaveBeenCalledTimes(4);
      await sendJson("/x", { n: 1 }, "POST"); expect(f).toHaveBeenCalledTimes(4);   // the second click, just after the first was saved
      vi.advanceTimersByTime(2000);
      await sendJson("/x", { n: 1 }, "POST"); expect(f).toHaveBeenCalledTimes(5);
    } finally { vi.useRealTimers(); }
  });
  it("a refused addition can be sent again at once", async () => {
    const f = vi.fn(async () => json({ error: "x" }, 400)); vi.stubGlobal("fetch", f);
    await sendJson("/y", { n: 1 }, "POST"); await sendJson("/y", { n: 1 }, "POST"); expect(f).toHaveBeenCalledTimes(2);
  });
  it("no connection is an answer with a message, never a thrown error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const r = await send("/x", { method: "DELETE" });
    expect(r.ok).toBe(false); expect((await r.json()).error).toContain("تعذر الاتصال");
  });
});

describe("reading", () => {
  it("tells an answer from a failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ a: 1 }))); expect(await getJson("/x")).toEqual({ ok: true, data: { a: 1 } });
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "تعذرت القراءة" }, 500))); expect(await getJson("/x")).toEqual({ ok: false, error: "تعذرت القراءة" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502 }))); expect(await getJson("/x")).toMatchObject({ ok: false });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("x"); })); expect(await getJson("/x")).toMatchObject({ ok: false, error: expect.stringContaining("تعذر الاتصال") });
  });

  it("keeps a section's last answer for moving between sections, and drops every answer once something is saved", async () => {
    forgetReads(); remember("/a", { n: 1 }); remember("/b", { n: 2 });
    expect(recall("/a")).toEqual({ n: 1 }); expect(recall("/c")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "x" }), { status: 400 })));
    await sendJson("/save-refused", { v: 1 }); expect(recall("/b")).toEqual({ n: 2 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    await sendJson("/save", { v: 1 }); expect(recall("/a")).toBeNull(); expect(recall("/b")).toBeNull();
  });
  it("does not show an answer older than five minutes", () => {
    vi.useFakeTimers(); try { forgetReads(); remember("/old", { n: 1 }); vi.advanceTimersByTime(5 * 60_000 + 1); expect(recall("/old")).toBeNull(); } finally { vi.useRealTimers(); }
  });
});
