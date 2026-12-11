import { test } from "node:test"
import assert from "node:assert/strict"
import { gate, SESSION_COOKIE, C34_OPEN_URL } from "../lib/c34-gate.js"

const SECRET = "s".repeat(40)
// Made by c34-website's createAppPass({ sub: "user-123", aud: "shift-planner", ttlSeconds: 120 }, SECRET, 1_800_000_000)
const C34_PASS =
  "eyJ2IjoxLCJzdWIiOiJ1c2VyLTEyMyIsImF1ZCI6InNoaWZ0LXBsYW5uZXIiLCJleHAiOjE4MDAwMDAxMjB9.Pmy5a20s2GpL2ExCNE5-OWPsxkqyXVb9nzhyE2cXzE4"
const NOW = 1_800_000_000

const req = (path, cookie) =>
  new Request(`https://shift-planner-round-the-clock.vercel.app${path}`, cookie ? { headers: { cookie } } : {})

const sessionFrom = (decision) => decision.headers["set-cookie"].split(";")[0]

test("signed-out visitors are sent to sign in on c34ai.com", async () => {
  const d = await gate(req("/"), SECRET, NOW)
  assert.equal(d.status, 303)
  assert.equal(d.headers.location, C34_OPEN_URL)
  assert.equal(C34_OPEN_URL, "https://c34ai.com/api/go/shift-planner")
})

test("a valid pass from c34ai.com starts a session and drops the pass from the URL", async () => {
  const d = await gate(req(`/c34/enter?pass=${C34_PASS}`), SECRET, NOW)
  assert.equal(d.status, 303)
  assert.equal(d.headers.location, "/")
  const cookie = d.headers["set-cookie"]
  assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=`))
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /Secure/)
  assert.match(cookie, /SameSite=Lax/)
  assert.match(cookie, /Path=\//)
})

test("with a session the app opens", async () => {
  const entered = await gate(req(`/c34/enter?pass=${C34_PASS}`), SECRET, NOW)
  const d = await gate(req("/index.html", sessionFrom(entered)), SECRET, NOW + 60)
  assert.equal(d.status, "next")
})

test("the session runs out after 12 hours and the visitor goes back through c34ai.com", async () => {
  const entered = await gate(req(`/c34/enter?pass=${C34_PASS}`), SECRET, NOW)
  const d = await gate(req("/", sessionFrom(entered)), SECRET, NOW + 12 * 3600 + 1)
  assert.equal(d.status, 303)
  assert.equal(d.headers.location, C34_OPEN_URL)
})

test("expired, forged or wrong-secret passes are refused", async () => {
  for (const [pass, secret, now] of [
    [C34_PASS, SECRET, NOW + 121],
    [C34_PASS, "x".repeat(40), NOW],
    [C34_PASS.replace("eyJ2", "eyJ3"), SECRET, NOW],
    ["garbage", SECRET, NOW],
  ]) {
    const d = await gate(req(`/c34/enter?pass=${encodeURIComponent(pass)}`), secret, now)
    assert.equal(d.status, 303)
    assert.equal(d.headers.location, C34_OPEN_URL)
    assert.equal(d.headers["set-cookie"], undefined)
  }
})

test("a pass can't be used as a session cookie", async () => {
  const d = await gate(req("/", `${SESSION_COOKIE}=${C34_PASS}`), SECRET, NOW)
  assert.equal(d.status, 303)
})

test("a forged session cookie is refused", async () => {
  const body = Buffer.from(JSON.stringify({ v: 1, sub: "x", aud: "shift-planner-session", exp: NOW + 999 })).toString("base64url")
  const d = await gate(req("/", `${SESSION_COOKIE}=${body}.AAAA`), SECRET, NOW)
  assert.equal(d.status, 303)
})

test("without the shared secret the app stays closed", async () => {
  for (const secret of [undefined, "", "short"]) {
    const d = await gate(req("/"), secret, NOW)
    assert.equal(d.status, 503)
  }
})
