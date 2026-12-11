import { next } from "@vercel/functions"
import { gate } from "./lib/c34-gate.js"

// Every page needs a C34 sign-in. manifest.json stays open because browsers fetch it
// without cookies when installing the app.
export const config = {
  matcher: ["/((?!manifest\\.json).*)"],
}

export default async function middleware(request) {
  const decision = await gate(request, process.env.SHIFT_PLANNER_PASS_SECRET)
  if (decision.status === "next") return next({ headers: { "cache-control": "private, no-store" } })
  return new Response(decision.body ?? null, { status: decision.status, headers: decision.headers })
}
