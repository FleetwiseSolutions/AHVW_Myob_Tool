import { adminPasswordMethod } from "./adminPasswordPolicy.mjs";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { selectPublicKey } from "./ahvwPublicKey";

export function publicSupabaseKey() {
  return selectPublicKey(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export const ADMIN_COOKIE = "ahvw_admin_access";
export function authClient(token?: string) {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, publicSupabaseKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  });
}
export function allowedAdmin(id?: string) {
  const expected = process.env.AHVW_ADMIN_UID?.trim();
  return !!expected && !!id && id === expected;
}
export async function verifiedAdmin() {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token || !process.env.AHVW_ADMIN_UID) return null;
  try {
    const client = authClient(token);
    const { data, error } = await client.auth.getUser(token);
    if (error || !allowedAdmin(data.user?.id) || !data.user?.email_confirmed_at || !adminPasswordMethod(token)) return null;
    return { client, id: data.user.id };
  } catch { return null; }
}
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  return !!origin && origin === new URL(req.url).origin;
}
export function rejected(status: number, error: string) {
  return NextResponse.json({ error, safeToRetry: true }, { status, headers: { "Cache-Control": "no-store" } });
}
export const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };
