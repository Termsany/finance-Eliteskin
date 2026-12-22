import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { testDaftra } from "@/lib/daftra";

// The read-only Daftra client against a stubbed fetch (no network). Synthetic data only.
const cfg = { sub: "demo", key: "k", domain: "daftra.test.invalid", source: "app" as const };
const okPage = () => new Response(JSON.stringify({ result: "successful", data: [], pagination: { total_results: 7 } }), { status: 200 });

describe("Daftra GET retries", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("tries again after a network error or a timeout, like it does after 429 / 5xx", async () => {
    vi.useFakeTimers();
    const f = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockRejectedValueOnce(new DOMException("The operation timed out", "TimeoutError")).mockResolvedValueOnce(okPage());
    vi.stubGlobal("fetch", f);
    const p = testDaftra(cfg);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(p).resolves.toEqual({ clients: 7 });
    expect(f).toHaveBeenCalledTimes(3);
  });
  it("gives up after the same bounded number of attempts and reports the network error", async () => {
    vi.useFakeTimers();
    const f = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", f);
    const p = testDaftra(cfg).catch(e => e as Error);
    await vi.advanceTimersByTimeAsync(60_000);
    const e = await p;
    expect(e).toBeInstanceOf(Error); expect((e as Error).message).toMatch(/Daftra clients\.json/);
    expect(f).toHaveBeenCalledTimes(3);
  });
  it("does not retry an answer that is a plain refusal (HTTP 401)", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ result: "failed", message: "bad key" }), { status: 401 }));
    vi.stubGlobal("fetch", f);
    await expect(testDaftra(cfg)).rejects.toThrow(/HTTP 401/);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
