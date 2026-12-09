// Sign-in check for Shift Planner: only people signed in to C34 (c34ai.com) can open the app.
//
// c34ai.com/api/go/shift-planner checks the C34 sign-in, then sends the visitor to
// /c34/enter?pass=<2-minute signed pass>. We check the pass with the shared secret
// (SHIFT_PLANNER_PASS_SECRET, same value in both Vercel projects) and give the visitor
// our own 12-hour session cookie. Format of both: base64url(JSON).base64url(HMAC-SHA256).
// Uses Web Crypto only, so it runs in any Vercel middleware runtime.

export const C34_OPEN_URL = "https://c34ai.com/api/go/shift-planner"
export const SESSION_COOKIE = "sp_session"
export const ENTER_PATH = "/c34/enter"
const PASS_AUD = "shift-planner"
const SESSION_AUD = "shift-planner-session"
const SESSION_SECONDS = 12 * 3600

const enc = new TextEncoder()
const dec = new TextDecoder()
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))))
}

function sameString(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function sign(payload, secret) {
  const body = b64url(enc.encode(JSON.stringify(payload)))
  return `${body}.${await hmac(secret, body)}`
}

async function verify(token, secret, aud, now) {
  if (typeof token !== "string") return null
  const parts = token.split(".")
  if (parts.length !== 2) return null
  const [body, sig] = parts
  if (!sameString(sig, await hmac(secret, body))) return null
  try {
    const p = JSON.parse(dec.decode(fromB64url(body)))
    if (p.v !== 1 || p.aud !== aud || typeof p.sub !== "string" || !p.sub) return null
    if (typeof p.exp !== "number" || p.exp < now) return null
    return p
  } catch {
    return null
  }
}

function readCookie(request, name) {
  const header = request.headers.get("cookie") || ""
  for (const part of header.split(";")) {
    const i = part.indexOf("=")
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return undefined
}

const toC34 = () => ({ status: 303, headers: { location: C34_OPEN_URL, "cache-control": "no-store" } })

/**
 * Decides what happens to a request. Returns { status: "next" } to serve the app,
 * or { status, headers, body? } for a response.
 */
export async function gate(request, secret, now = Math.floor(Date.now() / 1000)) {
  if (!secret || secret.trim().length < 32) {
    return {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      body: "Shift Planner sign-in isn't set up yet. Please try again later.",
    }
  }
  secret = secret.trim()
  const url = new URL(request.url)

  if (url.pathname === ENTER_PATH) {
    const pass = await verify(url.searchParams.get("pass"), secret, PASS_AUD, now)
    if (!pass) return toC34()
    const session = await sign({ v: 1, sub: pass.sub, aud: SESSION_AUD, exp: now + SESSION_SECONDS }, secret)
    return {
      status: 303,
      headers: {
        location: "/",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "set-cookie": `${SESSION_COOKIE}=${session}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`,
      },
    }
  }

  if (await verify(readCookie(request, SESSION_COOKIE), secret, SESSION_AUD, now)) return { status: "next" }
  return toC34()
}
