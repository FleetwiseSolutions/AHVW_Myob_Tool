import { NextResponse } from "next/server";

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { cookieOptions, rejected, verifiedAdmin } from "@/lib/ahvwAdmin";
export async function GET() {
  if (!(await verifiedAdmin())) return rejected(401,"Administrator login required");
  const state=randomBytes(32).toString("hex");
  (await cookies()).set("ahvw_myob_state",state,{...cookieOptions,maxAge:600});
  const clientId = process.env.NEXT_PUBLIC_MYOB_CLIENT_ID!;
  const redirectUri = process.env.MYOB_REDIRECT_URI!;

  const authUrl = `https://secure.myob.com/oauth2/account/authorize?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=CompanyFile`;

  const target=new URL(authUrl);
  target.searchParams.set("state",state);
  return NextResponse.redirect(target);
}
