import { describe, expect, it } from "vitest";
import {
  MIN_SERVICE_TOKEN_LENGTH,
  parseBearer,
  serviceAuthLogLine,
  verifyServiceToken,
} from "@/lib/service-auth";

const GOOD = "a".repeat(MIN_SERVICE_TOKEN_LENGTH);

describe("parseBearer", () => {
  it("reads the token out of a well-formed header", () => {
    expect(parseBearer("Bearer abc123")).toBe("abc123");
  });

  it("accepts the scheme in any case, because RFC 7235 does", () => {
    expect(parseBearer("bearer abc123")).toBe("abc123");
    expect(parseBearer("BEARER abc123")).toBe("abc123");
  });

  it("tolerates surrounding and internal whitespace", () => {
    expect(parseBearer("  Bearer   abc123  ")).toBe("abc123");
    expect(parseBearer("Bearer\tabc123")).toBe("abc123");
  });

  it("returns null for anything that is not a bearer", () => {
    expect(parseBearer(null)).toBeNull();
    expect(parseBearer("")).toBeNull();
    expect(parseBearer("Bearer")).toBeNull();
    expect(parseBearer("Bearer   ")).toBeNull();
    expect(parseBearer("Basic abc123")).toBeNull();
  });
});

describe("verifyServiceToken", () => {
  it("accepts the configured token", () => {
    expect(verifyServiceToken(`Bearer ${GOOD}`, { SERVICE_TOKEN: GOOD })).toEqual({
      ok: true,
    });
  });

  it("refuses a different token", () => {
    expect(
      verifyServiceToken(`Bearer ${"b".repeat(MIN_SERVICE_TOKEN_LENGTH)}`, {
        SERVICE_TOKEN: GOOD,
      })
    ).toEqual({ ok: false, reason: "mismatch" });
  });

  it("refuses a token that only shares a prefix", () => {
    expect(
      verifyServiceToken(`Bearer ${GOOD.slice(0, -1)}z`, { SERVICE_TOKEN: GOOD })
    ).toEqual({ ok: false, reason: "mismatch" });
  });

  it("refuses a prefix of the real token, without throwing on the length gap", () => {
    // timingSafeEqual throws on uneven inputs; hashing first is what stops
    // this case from becoming a 500 that also confirms the length.
    expect(verifyServiceToken("Bearer a", { SERVICE_TOKEN: GOOD })).toEqual({
      ok: false,
      reason: "mismatch",
    });
  });

  it("authenticates nobody when no token is configured", () => {
    expect(verifyServiceToken(`Bearer ${GOOD}`, {})).toEqual({
      ok: false,
      reason: "not_configured",
    });
    // An empty bearer against an empty environment must not pass either.
    expect(verifyServiceToken("Bearer ", { SERVICE_TOKEN: "" })).toEqual({
      ok: false,
      reason: "not_configured",
    });
  });

  it("refuses a configured token that is too short to be a credential", () => {
    const short = "a".repeat(MIN_SERVICE_TOKEN_LENGTH - 1);
    expect(verifyServiceToken(`Bearer ${short}`, { SERVICE_TOKEN: short })).toEqual({
      ok: false,
      reason: "token_too_short",
    });
  });

  it("reports a missing header separately from a wrong one", () => {
    expect(verifyServiceToken(null, { SERVICE_TOKEN: GOOD })).toEqual({
      ok: false,
      reason: "missing_bearer",
    });
  });
});

describe("serviceAuthLogLine", () => {
  it("names the two operator mistakes", () => {
    expect(serviceAuthLogLine("not_configured")).toContain("SERVICE_TOKEN is not set");
    expect(serviceAuthLogLine("token_too_short")).toContain("shorter than");
  });

  it("stays quiet about the caller's own failures", () => {
    expect(serviceAuthLogLine("mismatch")).toBeNull();
    expect(serviceAuthLogLine("missing_bearer")).toBeNull();
  });
});
