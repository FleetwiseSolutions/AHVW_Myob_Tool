import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, rejected, sameOrigin } from "@/lib/ahvwAdmin";
export async function POST(req: Request) {
  if (!sameOrigin(req)) return rejected(403, "Request origin rejected");
  const store = await cookies();
  const token = store.get(ADMIN_COOKIE)?.value;
  // Clear the browser cookies even if remote session revocation is unavailable.
  store.delete(ADMIN_COOKIE);
  store.delete("myob_access_token");
  store.delete("ahvw_myob_state");
  let revoked = false;
  if (token) {
    try {
      // Auth sign-out endpoint accepts the current access token directly.
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${token}` }, cache: "no-store" });
      revoked = response.ok;
    } catch { /* browser cookies are already cleared */ }
  }
  return NextResponse.json({ success: true, remoteRevoked: revoked }, { headers: { "Cache-Control": "no-store" } });
}
