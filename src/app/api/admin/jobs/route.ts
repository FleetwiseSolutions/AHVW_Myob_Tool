import { NextResponse } from "next/server";
import { verifiedAdmin, rejected } from "@/lib/ahvwAdmin";
export const dynamic="force-dynamic";
export async function GET() {
  const admin=await verifiedAdmin();
  if(!admin) return rejected(401,"Administrator login required");
  try {
    let allJobs: unknown[] = [];
    let start = 0;
    const pageSize = 1000;
    let moreDataAvailable = true;

    while (moreDataAvailable) {
      const { data, error } = await admin.client
        .from("Job")
        .select(`
          *,
          Customer (
            id,
            name,
            email,
            phone,
            jobDueDateType,
            balanceDueDate
          ),
          Vehicle (
            id,
            registration,
            vin,
            make,
            model,
            year,
            type,
            fleetNo
          ),
          JobPart (
            id,
            jobId,
            partId,
            quantity,
            sellPrice,
            comments,
            Part (
              id,
              manufacturingPartNumber,
              myobAccountUID,
              description,
              invoiceDisplay
            )
          )
        `)
        .in("status", ["COMPLETED", "CASH"])
        .range(start, start + pageSize - 1);

      if (error) {
        throw error;
      }

      if (!data || data.length === 0) {
        moreDataAvailable = false;
      } else {
        allJobs = allJobs.concat(data);
        start += pageSize;

        // If fewer than pageSize rows were returned, we've reached
        // the end and don't need another request.
        if (data.length < pageSize) {
          moreDataAvailable = false;
        }
      }
    }

    return NextResponse.json(allJobs,{headers:{"Cache-Control":"no-store"}});
  } catch { return rejected(503,"Could not load jobs"); }
}
