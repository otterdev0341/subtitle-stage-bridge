/** Small HMAC-signed tokens for links that must not be forgeable, such as organization invites. */

async function mac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)),
  );
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const b64url = (text: string) =>
  btoa(unescape(encodeURIComponent(text)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const fromB64url = (text: string) =>
  decodeURIComponent(escape(atob(text.replace(/-/g, "+").replace(/_/g, "/"))));

export async function signToken(
  secret: string,
  purpose: string,
  payload: Record<string, string | number | null>,
  expiresAt: number,
): Promise<string> {
  const body = b64url(JSON.stringify({ ...payload, exp: expiresAt }));
  return `${body}.${await mac(secret, `${purpose}:${body}`)}`;
}

export async function verifyToken<T extends Record<string, unknown>>(
  secret: string,
  purpose: string,
  token: string,
  now: number,
): Promise<(T & { exp: number }) | null> {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = await mac(secret, `${purpose}:${body}`);
  let diff = sig.length ^ expected.length;
  for (let i = 0; i < Math.max(sig.length, expected.length); i++)
    diff |= (sig.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  if (diff !== 0) return null;
  try {
    const data = JSON.parse(fromB64url(body)) as T & { exp: number };
    return typeof data.exp === "number" && data.exp > now ? data : null;
  } catch {
    return null;
  }
}
