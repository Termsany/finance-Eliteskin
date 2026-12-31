import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";

// The proxy: which paths are open without a session, and the same-origin check on mutating API requests.
const r = (p: string, init: { method?: string; headers?: Record<string, string>; cookie?: boolean } = {}) =>
  new NextRequest(`https://finance.example.test${p}`, {
    method: init.method || "GET",
    headers: { host: "finance.example.test", ...(init.cookie ? { cookie: "ef_session=x.y" } : {}), ...init.headers },
  });
const passes = (res: Response) => res.headers.get("x-middleware-next") === "1";

afterEach(() => vi.unstubAllEnvs());

describe("public paths", () => {
  it("opens only the login page, its API, logout, health and the public images", () => {
    for (const p of ["/login", "/api/auth/login", "/api/auth/logout", "/api/health", "/brand/mark.png", "/icons/favicon-32.png"]) {
      const method = p.startsWith("/api/auth/") ? "POST" : "GET";
      expect(passes(proxy(r(p, { method, headers: { origin: "https://finance.example.test", "content-length": "20" } }))), p).toBe(true);
    }
  });
  it("no longer opens /api/shared/ (this app serves none) or other /api/auth/ paths", () => {
    expect(proxy(r("/api/shared/doctors")).status).toBe(401);
    expect(proxy(r("/api/auth/anything")).status).toBe(401);
    expect(proxy(r("/api/healthz")).status).toBe(401);
  });
  it("sends pages to the login page and APIs a 401 without a cookie", () => {
    expect(proxy(r("/settings")).status).toBe(307);
    expect(proxy(r("/api/admin/finance")).status).toBe(401);
  });
});

describe("same-origin check on mutating API requests", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    it(`${method}: refuses another origin even with a cookie`, async () => {
      const res = proxy(r("/api/admin/finance/goal", { method, cookie: true, headers: { origin: "https://evil.example" } }));
      expect(res.status).toBe(403);
      expect((await res.json()).error).toMatch(/مصدر/);
    });
    it(`${method}: allows the app's own origin`, () => {
      expect(passes(proxy(r("/api/admin/finance/goal", { method, cookie: true, headers: { origin: "https://finance.example.test" } })))).toBe(true);
    });
  }
  it("refuses Origin: null and a cross-site fetch without Origin", () => {
    expect(proxy(r("/api/account/password", { method: "POST", cookie: true, headers: { origin: "null" } })).status).toBe(403);
    expect(proxy(r("/api/account/password", { method: "POST", cookie: true, headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
  });
  it("protects the login form from cross-site posts too", () => {
    expect(proxy(r("/api/auth/login", { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(403);
  });
  it("accepts an extra origin only when APP_ORIGIN lists it", () => {
    const req = () => r("/api/admin/finance/goal", { method: "PUT", cookie: true, headers: { origin: "https://alt.example.test" } });
    expect(proxy(req()).status).toBe(403);
    vi.stubEnv("APP_ORIGIN", "https://alt.example.test");
    expect(passes(proxy(req()))).toBe(true);
  });
  it("leaves GET alone", () => {
    expect(passes(proxy(r("/api/admin/finance", { cookie: true, headers: { origin: "https://evil.example" } })))).toBe(true);
  });
});

describe("pages", () => {
  const APP = path.resolve(__dirname, "../src/app");
  const pages = (d: string): string[] => readdirSync(d).flatMap(n => {
    const p = path.join(d, n);
    return statSync(p).isDirectory() ? (n === "api" ? [] : pages(p)) : n === "page.tsx" ? [p] : [];
  });
  it("every page except the login page checks the session itself", () => {
    const missing = pages(APP).filter(p => !p.includes(`${path.sep}login${path.sep}`)).filter(p => !/getCurrentUser\(/.test(readFileSync(p, "utf8")));
    expect(missing).toEqual([]);
  });
  it("the login page shows no server configuration details", () => {
    const src = readFileSync(path.join(APP, "login/page.tsx"), "utf8");
    expect(src).not.toMatch(/\.env|APP_PASSWORD|SESSION_SECRET/);
    expect(src).not.toMatch(/window\.location/);
  });
});
