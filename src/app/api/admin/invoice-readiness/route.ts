import { NextResponse } from "next/server";
import { verifiedAdmin } from "@/lib/ahvwAdmin";
import { previewInvoiceReadiness } from "@/lib/ahvwInvoiceDb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(body: object, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  if (process.env.VERCEL_ENV !== "preview" ||
      process.env.VERCEL_GIT_COMMIT_REF !== "feature/labour-invoice-compatibility" ||
      process.env.AHVW_MYOB_WRITE_ENABLED !== "false") return reply({ error: "Not available" }, 404);
  if (!(await verifiedAdmin())) return reply({ error: "Administrator required" }, 401);
  if (process.env.NEXT_PUBLIC_MYOB_CLIENT_ID !== "preview-disabled" ||
      process.env.MYOB_CLIENT_SECRET !== "preview-disabled" ||
      process.env.MYOB_COMPANY_FILE_ID !== "local-test-company" ||
      process.env.MYOB_API_BASE_URL !== "https://example.invalid" ||
      process.env.MYOB_REDIRECT_URI !== "https://example.invalid/api/myob/callback" ||
      process.env.RESEND_API_KEY !== "re_preview_disabled" ||
      process.env.EMAIL_FROM !== "preview@example.invalid") return reply({ error: "Preview external integration isolation not verified" }, 503);
  try {
    const checks = await previewInvoiceReadiness();
    return reply({ ok: true, externalIntegrationIsolation: true, invoiceWritesDisabled: true, ...checks }, 200);
  } catch {
    // Never expose connection strings, credential fragments, SQL errors or row data.
    return reply({ error: "Restricted preview database verification failed" }, 503);
  }
}
