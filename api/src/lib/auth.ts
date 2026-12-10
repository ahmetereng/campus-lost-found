import type { HttpRequest } from "@azure/functions";
import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { HttpError } from "./http.js";

export interface User {
  oid: string;
  name: string;
}

const tenantId = process.env.ENTRA_TENANT_ID ?? "";
const clientId = process.env.ENTRA_CLIENT_ID ?? "";
const REQUIRED_SCOPE = "access_as_user";

// Entra ID signing keys, fetched and cached by jose.
const jwks = createRemoteJWKSet(
  new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`),
);

/** Validates the Entra ID access token (signature, issuer, audience, expiry, scope). */
export async function requireUser(req: HttpRequest): Promise<User> {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) {
    throw new HttpError(401, "Sign in required");
  }

  try {
    const { payload } = await jwtVerify(header.slice(7), jwks, {
      issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
      audience: clientId,
    });
    const scopes = String(payload.scp ?? "").split(" ");
    if (!scopes.includes(REQUIRED_SCOPE)) {
      throw new HttpError(403, "Token is missing the API scope");
    }
    return {
      oid: String(payload.oid),
      name: String(payload.name ?? payload.preferred_username ?? "Unknown"),
    };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof errors.JOSEError) throw new HttpError(401, "Invalid or expired token");
    throw err;
  }
}

/** Constant-time comparison for the Lambda callback secret. */
export function secretMatches(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
