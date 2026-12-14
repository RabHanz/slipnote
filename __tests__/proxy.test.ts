import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "../proxy";

const COOKIES = [
  "authjs.session-token",
  "__Secure-authjs.session-token",
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
];

function run(path: string, cookie?: string) {
  const req = new NextRequest(`https://slip.test${path}`, {
    headers: cookie ? { cookie: `${cookie}=x` } : {},
  });
  const res = proxy(req);
  return { status: res.status, location: res.headers.get("location"), next: res.headers.get("x-middleware-next") };
}

describe("proxy", () => {
  it("sends signed-out visitors of protected pages to login with the path", () => {
    for (const path of ["/dashboard", "/automations/x", "/logs", "/settings/team/a"]) {
      expect(run(path)).toEqual({
        status: 307,
        location: `https://slip.test/login?callbackUrl=${encodeURIComponent(path)}`,
        next: null,
      });
    }
    expect(run("/settings?tab=team").location).toBe("https://slip.test/login?callbackUrl=%2Fsettings");
  });

  it("lets any of the session cookies through", () => {
    for (const c of COOKIES) expect(run("/dashboard", c)).toEqual({ status: 200, location: null, next: "1" });
    expect(run("/dashboard", "other-cookie").status).toBe(307);
  });

  it("sends signed-in visitors of /login to the dashboard", () => {
    expect(run("/login", COOKIES[0])).toEqual({ status: 307, location: "https://slip.test/dashboard", next: null });
    expect(run("/login").next).toBe("1");
  });

  it("leaves look-alike paths alone", () => {
    expect(run("/dashboards").next).toBe("1");
    expect(run("/login/x", COOKIES[0]).next).toBe("1");
  });

  it("keeps the matcher", () => {
    expect(config).toEqual({
      matcher: ["/dashboard/:path*", "/automations/:path*", "/logs/:path*", "/settings/:path*", "/login"],
    });
  });
});
