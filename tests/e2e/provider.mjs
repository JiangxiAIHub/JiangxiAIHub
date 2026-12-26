// Deterministic provider boundaries only. The normal application still issues,
// persists, verifies, scopes and revokes its own account/session/draft data.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export const issuer = "https://api.d1v.ai";
const clientId = "local-e2e-client";
export const fixtureEnv = {
  D1V_OAUTH_CLIENT_ID: clientId,
  D1V_OAUTH_CLIENT_SECRET: "synthetic-oidc-client-secret",
  AUTH_SECRET: "synthetic-fixture-strong-secret-for-local-E2E-only",
  RESEND_FROM_EMAIL: "no-reply@example.test",
  RESEND_API_KEY: "NOT-A-RESEND-KEY",
};
export async function provider() {
  const key = await generateKeyPair("ES256");
  const jwk = {
    ...(await exportJWK(key.publicKey)),
    alg: "ES256",
    kid: "fixture-one",
    use: "sig",
  };
  const codes = new Map(),
    mail = new Map(),
    media = new Map();
  const responses = [];
  function authorize(
    href,
    base,
    subject = "fixture-browser-subject",
    claims = {}
  ) {
    const request = new URL(href).searchParams;
    assert.equal(request.get("code_challenge_method"), "S256");
    assert.equal(request.get("client_id"), clientId);
    assert.equal(request.get("redirect_uri"), base + "/api/auth/d1v/callback");
    const code = randomUUID();
    codes.set(code, {
      subject,
      email: claims.email ?? subject + "@example.test",
      verified: claims.verified ?? true,
      nonce: request.get("nonce"),
      challenge: request.get("code_challenge"),
    });
    const back = new URL(request.get("redirect_uri"));
    back.search = new URLSearchParams({
      state: request.get("state"),
      code,
      iss: issuer,
    });
    return back.href;
  }
  async function fetchImpl(input, init = {}) {
    const url = String(input?.url ?? input);
    if (url === issuer + "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/fixture/authorize",
        token_endpoint: issuer + "/fixture/token",
        jwks_uri: issuer + "/fixture/jwks",
      });
    if (url === issuer + "/fixture/jwks") return Response.json({ keys: [jwk] });
    if (url === issuer + "/fixture/token") {
      const params = new URLSearchParams(init.body);
      const exchange = codes.get(params.get("code"));
      assert.ok(exchange, "Only an issued authorization code can be exchanged");
      codes.delete(params.get("code"));
      assert.equal(
        createHash("sha256")
          .update(params.get("code_verifier"))
          .digest("base64url"),
        exchange.challenge
      );
      const token = await new SignJWT({
        nonce: exchange.nonce,
        email: exchange.email,
        email_verified: exchange.verified,
        name: "测试成员",
      })
        .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
        .setSubject(exchange.subject)
        .setIssuer(issuer)
        .setAudience(clientId)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(key.privateKey);
      responses.push(token);
      return Response.json({
        id_token: token,
        access_token: "unused-fixture-upstream-token",
        token_type: "Bearer",
        expires_in: 300,
      });
    }
    if (url === "https://api.resend.com/emails") {
      const body = JSON.parse(init.body);
      const email = Array.isArray(body.to) ? body.to[0] : body.to;
      assert.match(email, /@example\.test$/);
      const otp = String(body.text).match(/(?<!\d)\d{6}(?!\d)/)?.[0];
      assert.ok(otp);
      mail.set(email, otp);
      return Response.json({ id: "local-mail-message" });
    }
    const assetPrefix = "https://storage.d1v.ai/public/files/";
    if (url.startsWith(assetPrefix)) {
      const asset = media.get(url.slice(assetPrefix.length));
      if (!asset) return new Response(null, { status: 404 });
      return new Response(asset.bytes, {
        status: 200,
        headers: {
          "Content-Type": asset.mime,
          "Content-Length": String(asset.bytes.length),
        },
      });
    }
    throw new Error("Unexpected outbound destination (network prohibited)");
  }
  return { authorize, fetchImpl, mail, media, responses };
}
