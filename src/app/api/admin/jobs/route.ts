import { NextResponse } from "next/server";
import { verifiedAdmin, rejected } from "@/lib/ahvwAdmin";
import { listInvoiceJobs } from "@/lib/ahvwInvoiceDb";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET() {
  if (!(await verifiedAdmin())) return rejected(401, "Administrator login required");
  try {
    return NextResponse.json(await listInvoiceJobs(), {headers:{"Cache-Control":"no-store"}});
  } catch { return rejected(503, "Could not load jobs"); }
}
