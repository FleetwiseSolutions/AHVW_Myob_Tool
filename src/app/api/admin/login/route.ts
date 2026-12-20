import { adminPasswordMethod } from "@/lib/adminPasswordPolicy.mjs";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, allowedAdmin, authClient, cookieOptions, rejected, sameOrigin } from "@/lib/ahvwAdmin";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return rejected(403, "Request origin rejected");
  if (!process.env.AHVW_ADMIN_UID) return rejected(503, "Administrator identity not configured");
  try {
    const { email, password } = await req.json();
    if (typeof email !== "string" || typeof password !== "string" || !email || !password) return rejected(400, "Email and password required");
    const client = authClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.session || !allowedAdmin(data.user?.id) || !data.user?.email_confirmed_at || !adminPasswordMethod(data.session.access_token)) return rejected(401, "Administrator login unsuccessful");
    const store = await cookies();
    store.delete("myob_access_token");
    store.delete("ahvw_myob_state");
    store.set(ADMIN_COOKIE, data.session.access_token, { ...cookieOptions, maxAge: Math.min(data.session.expires_in, 3600) });
    return NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  } catch { return rejected(503, "Login unavailable"); }
}
