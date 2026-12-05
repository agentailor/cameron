import { describe, expect, it } from "vitest";
import { AuthorizationResponseError, ClientError, ResponseBodyError } from "openid-client";
import { classifyCallbackError, tokenAuthMethod } from "./oidc";

const coded = (code: string) => Object.assign(new ClientError("x"), { code });

describe("classifyCallbackError", () => {
  it("treats an ID token that didn't validate as refused", () => {
    expect(classifyCallbackError(coded("OAUTH_JWT_CLAIM_COMPARISON_FAILED"))).toEqual({
      kind: "refused",
      reason: "invalid_token",
    });
    expect(classifyCallbackError(coded("OAUTH_INVALID_RESPONSE"))).toMatchObject({
      kind: "refused",
    });
  });

  it("keeps a provider's error code, if it is a short code", () => {
    const body = Object.create(ResponseBodyError.prototype, { error: { value: "invalid_grant" } });
    expect(classifyCallbackError(body)).toEqual({ kind: "failed", error: "invalid_grant" });
    const auth = Object.create(AuthorizationResponseError.prototype, {
      error: { value: "access denied <script>" },
    });
    expect(classifyCallbackError(auth)).toEqual({ kind: "failed", error: "authorization_error" });
  });

  it("anything else is a failure to reach the provider", () => {
    expect(classifyCallbackError(new TypeError("fetch failed"))).toEqual({
      kind: "failed",
      error: "provider_unreachable",
    });
    expect(classifyCallbackError(coded("OAUTH_HTTP_REQUEST_FORBIDDEN"))).toEqual({
      kind: "failed",
      error: "oauth_http_request_forbidden",
    });
  });
});

describe("tokenAuthMethod", () => {
  it("sends the secret in the body whenever the provider lists post", () => {
    // Google's discovery lists both; Basic's encoding of `-` and `.` breaks its client lookup.
    expect(tokenAuthMethod(["client_secret_post", "client_secret_basic"])).toBe("post");
    expect(tokenAuthMethod(["client_secret_post"])).toBe("post");
  });

  it("uses Basic when post isn't listed, or nothing is", () => {
    expect(tokenAuthMethod(["client_secret_basic"])).toBe("basic");
    expect(tokenAuthMethod(["private_key_jwt"])).toBe("basic");
    expect(tokenAuthMethod(undefined)).toBe("basic");
  });
});
