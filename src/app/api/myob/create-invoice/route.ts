import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import type { Part } from "@/lib/features/jobs/jobsSlice";
import { isDeepStrictEqual } from "node:util";
import { billingSnapshot, validBillingJob } from "@/lib/ahvwInvoiceBilling";
import { DEFAULT_COMMENT } from "@/lib/commentPresets";
import { fetchInvoicePdf, sendInvoicePdfEmail } from "@/lib/invoiceEmail";
interface PartType {
  name: string;
  quantity: number;
  price: number;
  description: string;
  Part: Part;
}

import { rejected, sameOrigin, verifiedAdmin } from "@/lib/ahvwAdmin";
import { preflightInvoice, completeInvoice, getInvoiceJob } from "@/lib/ahvwInvoiceDb";
import { validJobId, writesEnabled } from "@/lib/ahvwInvoicePolicy";
export const runtime="nodejs";
export async function POST(req: Request) {
  if (!sameOrigin(req)) return rejected(403,"Request origin rejected");
  if (!(await verifiedAdmin())) return rejected(401,"Administrator login required");
  if (!writesEnabled(process.env.AHVW_MYOB_WRITE_ENABLED)) return rejected(503,"Invoice creation disabled in this development environment");
  let attemptedInvoice: string | null = null;
  const reply=(data:Record<string,unknown>,init?:ResponseInit)=>NextResponse.json({...data,...(!attemptedInvoice?{safeToRetry:true}:{})},init);
  try {
    const { billing, invoiceComment, sendEmail, sendPdfEmail } = await req.json();
    const jobId = billing?.jobId;
    if (!validJobId(jobId)) return rejected(400,"Invalid Job identity");
    if (typeof sendEmail !== "boolean" || typeof sendPdfEmail !== "boolean" ||
        (sendPdfEmail && !sendEmail) ||
        (invoiceComment !== undefined && typeof invoiceComment !== "string")) {
      return rejected(400,"Invalid invoice options");
    }
    if (!(await preflightInvoice(jobId))) return rejected(409,"Job is no longer eligible for invoicing");
    const authoritativeJob = await getInvoiceJob(jobId);
    if (!authoritativeJob) return rejected(409,"Job is no longer eligible for invoicing");
    if (!validBillingJob(authoritativeJob)) return rejected(409,"Check billing quantities, prices, dates and MYOB item links before invoicing");
    const authoritativeBilling = billingSnapshot(authoritativeJob);
    if (!isDeepStrictEqual(billing, authoritativeBilling)) return rejected(409,"Job billing details changed. Review refreshed Job before invoicing");
    const { jobDate, customerName, vehicleRegistration, parts, jobType,
      customerJobDueDateType, customerBalanceDueDate, jobDescription, customerComments } = authoritativeBilling;

    // Retrieve stored access token from cookies

    const cookieStore = await cookies();

    const accessToken = cookieStore.get("myob_access_token")?.value;

    if (!accessToken) {
      return reply(
        { error: "Unauthorized. Please log in first." },
        { status: 401 }
      );
    }

    const companyFileId = process.env.MYOB_COMPANY_FILE_ID!;
    const apiBaseUrl = process.env.MYOB_API_BASE_URL!;
    const clientId = process.env.NEXT_PUBLIC_MYOB_CLIENT_ID!;

    // Fetch all customer contacts

    let customers: MyobCustomer[] = [];
    let nextPageLink = `${apiBaseUrl}/${companyFileId}/Contact/Customer`;

    while (nextPageLink) {
      const response = await fetch(nextPageLink, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "x-myobapi-key": clientId,
          "x-myobapi-version": "v2",
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) {
        return reply(
          { error: "Error fetching customer contacts" },
          { status: response.status }
        );
      }

      const data = await response.json();
      customers = customers.concat(data.Items);
      nextPageLink = data.NextPageLink;
    }

    // Search for the customer locally
    const matchedCustomer = customers.find((customer) => {
      const fullName =
        `${customer.FirstName} ${customer.LastName}`.toLowerCase();

      const companyName = customer.CompanyName?.toLowerCase();
      const searchName = customerName.toLowerCase();
      if (customer.IsIndividual) {
        return fullName === searchName;
      } else {
        return companyName === searchName;
      }
    });
    if (!matchedCustomer) {
      return reply(
        { error: "Customer not found" },
        { status: 404 }
      );
    }

    const taxCodesUrl = `${apiBaseUrl}/${companyFileId}/GeneralLedger/taxCode`;
    const taxCodesResponse = await fetch(taxCodesUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "x-myobapi-key": clientId,
        "x-myobapi-version": "v2",
        "Content-Type": "application/json",
      },
    });

    if (!taxCodesResponse.ok) {
      const errorData = await taxCodesResponse.json();
      console.error("Error fetching Tax Codes:", errorData);
      return reply(
        { error: errorData.Message || "Error fetching taxCodes" },
        { status: taxCodesResponse.status }
      );
    }

    type TaxCodeType = {
      Items: TaxCode[];
    };

    const taxCodesData: TaxCodeType = await taxCodesResponse.json();

    const matchedTaxCode = taxCodesData.Items.find((taxCode: TaxCode) => {
      const name = taxCode.Code.toLowerCase();
      return name === "GST".toLowerCase();
    });

    if (!matchedTaxCode) {
      return reply(
        { error: "Tax Code not found" },
        { status: 404 }
      );
    }

    const jobDescriptionItem = {
      Type: "Header",
      Description: `Vehicle Registration: ${jobDescription.registration}
Fleet No: ${jobDescription.fleetNo || "N/A"}
Odometer: ${Number(jobDescription.odometer) === 1 ? "N/A" : jobDescription.odometer}
Vehicle Type: ${jobDescription.vehicleType}
      `,
    };

    const customerCommentsItem = {
      Type: "Header",
      Description: customerComments,
    };

    const invoiceData = {
      Customer: { UID: matchedCustomer.UID },
      Number: `A${new Date().toISOString().slice(2, 19).replace(/[-T:]/g, "")}`,
      Date: new Date(jobDate).toISOString(),
      CustomerPurchaseOrderNumber: `${vehicleRegistration} - ${jobType}`,
      IsTaxInclusive: false,
      Terms: {
        PaymentIsDue: customerJobDueDateType,
        DiscountDate: 0,
        BalanceDueDate: customerBalanceDueDate,
        DiscountForEarlyPayment: 0,
        MonthlyChargeForLatePayment: 0,
      },

      Lines: [
        ...[jobDescriptionItem].filter(() => jobDescription),
        ...[customerCommentsItem].filter(() => customerComments),
        ...parts.map((part: PartType) => ({
          Type: "Transaction",
          Description: part.description,
          UnitCount: part.quantity,
          UnitPrice: part.price,
          ShipQuantity: part.quantity,
          DiscountPercent: 0,
          TaxCode: { UID: matchedTaxCode.UID },
          Item: { UID: part.Part.myobAccountUID },
          Total: parseFloat((part.price * part.quantity).toFixed(2)),
        })),
      ], // Empty initially

      // Falls back to the default preset only if the client sent nothing;
      // an empty string is respected (custom comment left blank).
      Comment:
        typeof invoiceComment === "string" ? invoiceComment : DEFAULT_COMMENT,
    };

    // Recheck immediately before the external accounting write.
    if (!(await preflightInvoice(jobId))) return rejected(409,"Job changed before invoice creation");
    const latestJob = await getInvoiceJob(jobId);
    if (!latestJob || !validBillingJob(latestJob) ||
        !isDeepStrictEqual(billingSnapshot(latestJob), authoritativeBilling)) {
      return rejected(409,"Job billing details changed before invoice creation. Review refreshed Job");
    }
    attemptedInvoice=invoiceData.Number;
    const response = await fetch(
      `${apiBaseUrl}/${companyFileId}/Sale/Invoice/Item`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "x-myobapi-key": clientId,
          "x-myobapi-version": "v2",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(invoiceData),
      }
    );

    if (!response.ok) {
      return reply({ error: "MYOB invoice outcome requires review. Do not create again until checked in MYOB.", invoiceNumber: attemptedInvoice, reviewRequired:true }, {status:502});
    }

    const location = response.headers.get("location");
    const uid = location?.split("/").pop();
    // Confirm the accounting record using the returned UID before updating Supabase.
    let jobSaved=false;
    try {
      if (uid && /^[a-zA-Z0-9-]+$/.test(uid)) {
        const check=await fetch(
          `${apiBaseUrl}/${companyFileId}/Sale/Invoice/Item/${uid}`,
          { headers: { Authorization: `Bearer ${accessToken}`, "x-myobapi-key":clientId, "x-myobapi-version":"v2", "Content-Type":"application/json" }, cache:"no-store" }
        );
        if(check.ok && (await check.json()).Number===invoiceData.Number) {
          jobSaved=await completeInvoice(jobId,invoiceData.Number);
        }
      }
    } catch { /* MYOB accepted the invoice; never repeat creation on save failure. */ }
    if(!jobSaved) return reply({success:true,invoiceNumber:invoiceData.Number,jobSaved:false,reviewRequired:true});

    if (!sendEmail || !sendPdfEmail) {
      return reply({
        success: true,
        invoiceNumber: invoiceData.Number,
          jobSaved: true,
      });
    }

    // The invoice already exists at this point, so an email failure must not
    // look like an invoice failure - report it separately.
    const customerEmail =
      matchedCustomer?.Addresses?.[0]?.Email || "ahvwpl@gmail.com";
    const recipientName =
      matchedCustomer.CompanyName ||
      `${matchedCustomer.FirstName ?? ""} ${matchedCustomer.LastName ?? ""}`.trim();
    const emailUrl = `${apiBaseUrl}/${companyFileId}/Sale/Invoice/Item/${uid}/Email`;

    try {
      if (sendPdfEmail) {
        if (!uid) throw new Error("MYOB did not return an invoice UID.");

        const pdf = await fetchInvoicePdf({
          apiBaseUrl,
          companyFileId,
          uid,
          accessToken,
          clientId,
        });

        await sendInvoicePdfEmail({
          to: customerEmail,
          subject: `Invoice - ${invoiceData.Number}`,
          text: "Please find attached your invoice.",
          filename: `Invoice-${invoiceData.Number}.pdf`,
          pdf,
        });

        return reply({
          success: true,
          emailSent: true,
          invoiceNumber: invoiceData.Number,
          jobSaved: true,
        });
      }
      
      const emailResponse = await fetch(emailUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "x-myobapi-key": clientId,
          "x-myobapi-version": "v2",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          FormTemplate: "AHVW - Service",
          To: [{ Email: customerEmail, Name: recipientName }],
          From: { Email: "ahvw@gmail.com", Name: "AHVW Pty. Ltd." },
          Subject: `Invoice - ${invoiceData.Number}`,
          Message: "Please find attached your invoice.",
        }),
      });

      if (!emailResponse.ok) {
        throw new Error(
          `Failed to send invoice email. Status: ${emailResponse.status}`
        );
      }

      return reply({
        success: true,
        emailSent: true,
        invoiceNumber: invoiceData.Number,
          jobSaved: true,
      });
    } catch (emailError) {
      console.error("Error sending invoice email:", emailError);
      return reply({
        success: true,
        emailSent: false,
        invoiceNumber: invoiceData.Number,
          jobSaved: true,
      });
    }
  } catch {
    if (attemptedInvoice) return reply({error:"Invoice outcome requires review. Check MYOB before any retry.",invoiceNumber:attemptedInvoice,reviewRequired:true},{status:502});
    console.error("Invoice preflight failed");
    return reply({ error: "Invoice preflight failed; no MYOB invoice request sent" }, { status: 503 });
  }
}
