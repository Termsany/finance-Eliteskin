import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { passwordProblem } from "@/lib/password-policy";
import { recordId, safeError, UserError } from "@/lib/request-ids";
import { isPrivateAddress, postPublicJson, publicHttpsUrl } from "@/lib/safe-url";

// Security rules that need no database. Synthetic data only.
const r = (p: string, init: { method?: string; headers?: Record<string, string> } = {}) => new NextRequest(`https://finance.example.test${p}`,
  { method: init.method || "GET", headers: { host: "finance.example.test", cookie: "ef_session=x.y", ...init.headers } });

describe("webhook address", () => {
  it("refuses this server's own network and anything that is not a plain public https address", () => {
    for (const u of ["http://hooks.example.com/x", "https://localhost/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://169.254.169.254/latest", "https://[::1]/",
      "https://db/", "https://db:5432/", "https://api.internal/", "https://user:pw@hooks.example.com/", "https://hooks.example.com:8443/", "file:///etc/passwd", "x"]) expect(publicHttpsUrl(u), u).toBeNull();
    expect(publicHttpsUrl("https://hooks.example.com/services/T/B")?.hostname).toBe("hooks.example.com");
  });
  it("knows private addresses, IPv4 inside IPv6 included", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.20.0.2", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "2002:7f00:1::"]) expect(isPrivateAddress(a), a).toBe(true);
    for (const a of ["93.184.216.34", "172.32.0.1", "2606:2800:220:1::1"]) expect(isPrivateAddress(a), a).toBe(false);
  });
  it("does not send when the name points inside, and never follows a redirect", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    await expect(postPublicJson("https://hooks.example.com/a", {}, async () => [{ address: "93.184.216.34" }, { address: "10.0.0.5" }])).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    await postPublicJson("https://hooks.example.com/a", {}, async () => [{ address: "93.184.216.34" }]);
    expect(f.mock.calls[0][1]?.redirect).toBe("error");
    f.mockRestore();
  });
});

describe("new password rules", () => {
  it("refuses short and well-known passwords", () => {
    for (const p of ["short1!", "password123", "Passw0rd!!", "1234567890", "aaaaaaaaaaaa", "EliteSkin2026", "qwertyuiop"]) expect(passwordProblem(p), p).toBeTruthy();
    expect(passwordProblem("brand-new-pass-789")).toBeNull();
  });
});

describe("ids and errors", () => {
  it("accepts only numbers PostgreSQL can hold", () => {
    expect(recordId("7")).toBe(7);
    for (const v of ["0", "-1", "99999999999", "1e3", "NaN", "1;--", "", null, 1.5, [1]]) expect(recordId(v), String(v)).toBeNull();
  });
  it("never shows a database message, and shows our own", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(safeError("t", new UserError("الاتفاقية غير موجودة."))).toEqual({ error: "الاتفاقية غير موجودة.", status: 400 });
    expect(JSON.stringify(safeError("t", new Error('relation "secret" does not exist')))).not.toMatch(/secret/);
    expect(safeError("t", Object.assign(new Error("out of range"), { code: "22003" })).status).toBe(400);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret/);
    log.mockRestore();
  });
});

describe("headers and sizes", () => {
  it("pages carry a fresh script nonce and no inline-script permission", () => {
    const csp = () => proxy(r("/")).headers.get("content-security-policy")!;
    const script = csp().split("; ").find(x => x.startsWith("script-src"))!;
    expect(script).toMatch(/'nonce-[A-Za-z0-9+/=]{20,}'/); expect(script).not.toMatch(/unsafe-inline|https:|\*/);
    expect(csp()).not.toBe(csp());
    expect(csp()).toMatch(/frame-ancestors 'none'/);
  });
  it("API answers are locked down and not stored", () => {
    const h = proxy(r("/api/admin/finance")).headers;
    expect(h.get("content-security-policy")).toMatch(/default-src 'none'/); expect(h.get("cache-control")).toBe("no-store");
  });
  it("refuses an oversized or unsized sign-in body", () => {
    const post = (len?: string) => proxy(r("/api/auth/login", { method: "POST", headers: { origin: "https://finance.example.test", ...(len ? { "content-length": len } : {}) } })).status;
    expect(post("30000000")).toBe(413); expect(post()).toBe(411); expect(post("40")).toBe(200);
  });
  it("every response gets the fixed headers and Next.js does not name itself", () => {
    const cfg = readFileSync("next.config.mjs", "utf8");
    for (const h of ["Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy"]) expect(cfg).toContain(h);
    expect(cfg).toMatch(/poweredByHeader: false/);
  });
});
