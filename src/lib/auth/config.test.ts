import { describe, expect, it } from "vitest";
import {
  findSignInProblems,
  parseIssuer,
  parseOwners,
  readSignInConfig,
  signInMode,
  trustsProxy,
} from "./config";

const SIGN_IN = {
  CAMERON_OIDC_ISSUER: "https://id.example.com/realms/home",
  CAMERON_OIDC_CLIENT_ID: "cameron",
  CAMERON_OIDC_CLIENT_SECRET: "secret",
  CAMERON_OWNERS: "Owner@Example.com, second@example.com",
};

describe("parseOwners", () => {
  it("splits, trims, lowercases and dedupes", () => {
    expect(parseOwners(" A@x.com ,b@x.com,,a@x.com ")).toEqual({
      owners: ["a@x.com", "b@x.com"],
      invalid: [],
    });
  });

  it("reports entries that aren't emails", () => {
    expect(parseOwners("a@x.com, bob, c@d").invalid).toEqual(["bob", "c@d"]);
  });

  it("is empty when unset", () => {
    expect(parseOwners(undefined)).toEqual({ owners: [], invalid: [] });
  });
});

describe("parseIssuer", () => {
  it("accepts https and http on loopback only", () => {
    expect(parseIssuer("https://id.example.com")?.href).toBe("https://id.example.com/");
    expect(parseIssuer("http://127.0.0.1:4000")).not.toBeNull();
    expect(parseIssuer("http://localhost:4000")).not.toBeNull();
    expect(parseIssuer("http://id.example.com")).toBeNull();
    expect(parseIssuer("https://id.example.com/?x=1")).toBeNull();
    expect(parseIssuer("not a url")).toBeNull();
  });
});

describe("findSignInProblems", () => {
  it("finds nothing when everything is set", () => {
    expect(findSignInProblems(SIGN_IN)).toEqual([]);
  });

  it("lists every missing variable at once", () => {
    expect(findSignInProblems({}).map((p) => p.variable)).toEqual([
      "CAMERON_OIDC_ISSUER",
      "CAMERON_OIDC_CLIENT_ID",
      "CAMERON_OIDC_CLIENT_SECRET",
      "CAMERON_OWNERS",
    ]);
  });

  it("refuses an owner list with a bad entry without echoing it", () => {
    const [problem] = findSignInProblems({ ...SIGN_IN, CAMERON_OWNERS: "a@x.com, secret-name" });
    expect(problem.variable).toBe("CAMERON_OWNERS");
    expect(problem.message).not.toContain("secret-name");
  });
});

describe("readSignInConfig", () => {
  it("defaults the display name to the issuer's host", () => {
    const cfg = readSignInConfig(SIGN_IN);
    expect(cfg?.displayName).toBe("id.example.com");
    expect(cfg?.owners).toEqual(["owner@example.com", "second@example.com"]);
  });

  it("uses the display name when set", () => {
    expect(
      readSignInConfig({ ...SIGN_IN, CAMERON_OIDC_DISPLAY_NAME: " Home ID " })?.displayName,
    ).toBe("Home ID");
  });

  it("is null when anything is missing", () => {
    expect(readSignInConfig({ ...SIGN_IN, CAMERON_OWNERS: "" })).toBeNull();
  });
});

describe("signInMode", () => {
  it("is oidc whenever sign-in is configured, in any environment", () => {
    expect(signInMode({ ...SIGN_IN, NODE_ENV: "development" })).toBe("oidc");
    expect(signInMode({ ...SIGN_IN, NODE_ENV: "production" })).toBe("oidc");
  });

  it("is local only in development with nothing set", () => {
    expect(signInMode({ NODE_ENV: "development" })).toBe("local");
  });

  it("fails closed outside development, or when sign-in is half set up", () => {
    expect(signInMode({ NODE_ENV: "production" })).toBe("misconfigured");
    expect(signInMode({ NODE_ENV: "test" })).toBe("misconfigured");
    expect(signInMode({})).toBe("misconfigured");
    expect(signInMode({ NODE_ENV: "development", CAMERON_OWNERS: "a@x.com" })).toBe(
      "misconfigured",
    );
  });
});

describe("trustsProxy", () => {
  it("only for an explicit true", () => {
    expect(trustsProxy({ CAMERON_TRUST_PROXY: "true" })).toBe(true);
    expect(trustsProxy({ CAMERON_TRUST_PROXY: "TRUE " })).toBe(true);
    expect(trustsProxy({ CAMERON_TRUST_PROXY: "1" })).toBe(false);
    expect(trustsProxy({})).toBe(false);
  });
});
