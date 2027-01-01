import { createHmac, timingSafeEqual } from "node:crypto";
import type { Job } from "./features/jobs/jobsSlice";
import { invoiceReview } from "./ahvwInvoiceBilling";

export function invoiceClient(accessToken: string) {
  const apiBaseUrl = process.env.MYOB_API_BASE_URL;
  const companyFileId = process.env.MYOB_COMPANY_FILE_ID;
  const clientId = process.env.NEXT_PUBLIC_MYOB_CLIENT_ID;
  if (!apiBaseUrl || !companyFileId || !clientId) throw new Error("The MYOB company file is unavailable.");
  const base = new URL(apiBaseUrl.replace(/\/$/, "") + "/" + encodeURIComponent(companyFileId) + "/");
  const headers = {
    Authorization: "Bearer " + accessToken,
    "x-myobapi-key": clientId,
    "x-myobapi-version": "v2",
    "Content-Type": "application/json",
  };
  const request = (url: URL, init?: RequestInit) => {
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new Error("Unexpected MYOB company URL.");
    return fetch(url, {...init, headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000)});
  };
  async function get<T>(path: string, query?: Record<string, string>): Promise<T> {
    const url = new URL(path, base);
    Object.entries(query ?? {}).forEach(([key, value]) => url.searchParams.set(key, value));
    const response = await request(url);
    if (!response.ok) throw new Error("MYOB could not verify the invoice data.");
    return response.json();
  }
  async function list<T>(path: string, query?: Record<string, string>): Promise<T[]> {
    let url: URL | null = new URL(path, base);
    Object.entries(query ?? {}).forEach(([key, value]) => url!.searchParams.set(key, value));
    const items: T[] = [];
    const visited = new Set<string>();
    while (url) {
      if (visited.has(url.href)) throw new Error("MYOB returned a repeated page.");
      visited.add(url.href);
      const response = await request(url);
      if (!response.ok) throw new Error("MYOB could not verify the invoice data.");
      const page: { Items: T[]; NextPageLink?: string | null } = await response.json();
      items.push(...page.Items);
      url = page.NextPageLink ? new URL(page.NextPageLink, base) : null;
    }
    return items;
  }
  return { apiBaseUrl, companyFileId, clientId, accessToken, get, list,
    post: (path: string, payload: object) => request(new URL(path, base), {method: "POST", body: JSON.stringify(payload)}) };
}

type InvoiceClient = ReturnType<typeof invoiceClient>;

export async function prepareInvoice(job: Job, comment: string, client: InvoiceClient) {
  const review = invoiceReview(job);
  const {billing, customerLines} = review;
  const itemIds = [...new Set(customerLines.map(line => line.item))];
  if (itemIds.some(uid => !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uid))) {
    throw new Error("Check the MYOB item links on the invoice lines.");
  }
  const [customers, taxCodes] = await Promise.all([
    client.list<MyobCustomer>("Contact/Customer"),
    client.list<TaxCode>("GeneralLedger/taxCode"),
  ]);
  const searchName = billing.customerName.trim().toLowerCase();
  const matches = customers.filter(customer => customer.UID && customer.IsActive !== false &&
    (customer.IsIndividual
      ? [customer.FirstName, customer.LastName].filter(Boolean).join(" ")
      : customer.CompanyName)?.trim().toLowerCase() === searchName);
  if (matches.length !== 1) throw new Error("The job customer must match one active MYOB customer.");
  const customer = matches[0];
  const taxes = taxCodes.filter(tax => tax.UID && tax.Code.toUpperCase() === "GST" &&
    tax.IsActive !== false && (Number(tax.Rate) === 10 || Number(tax.Rate) === 0.1));
  if (taxes.length !== 1) throw new Error("MYOB must have one active GST code at 10%.");
  const tax = taxes[0];
  const items = new Map<string, string>();
  const accounts = new Map<string, string>();
  const allocation = {
    parts: {item: "1044", account: "4-1461", amount: 0},
    service: {item: "1015", account: "4-1450", amount: 0},
  };
  for (let start = 0; start < itemIds.length; start += 8) {
    await Promise.all(itemIds.slice(start, start + 8).map(async uid => {
      const item = await client.get<{UID?: string; Number?: string; IsActive?: boolean; IsSold?: boolean; IncomeAccount?: {DisplayID?: string}}>("Inventory/Item/" + uid);
      if (item.UID?.toLowerCase() !== uid.toLowerCase() || !item.Number || item.IsActive !== true || item.IsSold !== true) {
        throw new Error("A mapped MYOB item is inactive or unavailable for sales.");
      }
      items.set(uid, item.Number);
      accounts.set(uid, item.IncomeAccount?.DisplayID?.trim() ?? "");
    }));
  }
  // Repeated on submission by prepareInvoice, before claim or MYOB POST.
  for (const line of customerLines) {
    if (!line.income) throw new Error("Review every job line in Management before allocating income.");
    const target = allocation[line.income];
    if (items.get(line.item) !== target.item || accounts.get(line.item) !== target.account) {
      const kind = line.income === "parts" ? "parts" : "services and labour";
      throw new Error("Check the income allocation for " + kind + ". Expected MYOB " +
        target.item + " and income account " + target.account + ".");
    }
    target.amount += Math.round(line.subtotal * 100);
  }
  if (allocation.parts.amount + allocation.service.amount !== Math.round(review.subtotal * 100)) {
    throw new Error("Check the income allocation total against the invoice subtotal.");
  }
  allocation.parts.amount /= 100;
  allocation.service.amount /= 100;
  const {jobDescription} = billing;
  const payload = {
    Customer: {UID: customer.UID!},
    Date: new Date(billing.jobDate).toISOString(),
    CustomerPurchaseOrderNumber: billing.vehicleRegistration + " - " + billing.jobType,
    IsTaxInclusive: false,
    Terms: {
      PaymentIsDue: billing.customerJobDueDateType,
      DiscountDate: 0,
      BalanceDueDate: billing.customerBalanceDueDate,
      DiscountForEarlyPayment: 0,
      MonthlyChargeForLatePayment: 0,
    },
    Lines: [
      {Type: "Header" as const, Description: [
        "Vehicle Registration: " + jobDescription.registration,
        "Fleet No: " + (jobDescription.fleetNo || "N/A"),
        "Odometer: " + jobDescription.odometer,
        "Vehicle Type: " + jobDescription.vehicleType,
      ].join("\n")},
      ...(billing.customerComments ? [{Type: "Header" as const, Description: billing.customerComments}] : []),
      ...customerLines.map(line => ({
        Type: "Transaction" as const,
        Description: line.description,
        UnitCount: line.quantity,
        UnitPrice: line.price,
        ShipQuantity: line.quantity,
        DiscountPercent: 0,
        TaxCode: {UID: tax.UID!},
        Item: {UID: line.item},
        Total: line.subtotal,
      })),
    ],
    Comment: comment,
  };
  return {review: {...review, allocation}, payload, customer, items};
}

type PreparedInvoice = Awaited<ReturnType<typeof prepareInvoice>>;
export type InvoicePayload = PreparedInvoice["payload"] & {Number: string};

export function reviewToken(secret: string, job: Job, prepared: PreparedInvoice) {
  // Bind the approved bill, the exact database review, and the MYOB mappings to this admin session.
  return createHmac("sha256", secret).update(JSON.stringify({
    job, payload: prepared.payload, allocation: prepared.review.allocation, items: [...prepared.items].sort(([a], [b]) => a.localeCompare(b)),
  })).digest("hex");
}

export function matchesToken(expected: string, provided: unknown) {
  return typeof provided === "string" && /^[0-9a-f]{64}$/.test(provided) &&
    timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(provided, "hex"));
}

export type MyobReceipt = {
  UID?: string;
  Number?: string;
  Customer?: {UID?: string};
  IsTaxInclusive?: boolean;
  CustomerPurchaseOrderNumber?: string;
  Lines?: Array<{
    Type?: string; Description?: string; Item?: {UID?: string}; TaxCode?: {UID?: string};
    ShipQuantity?: number; UnitCount?: number; UnitPrice?: number; Total?: number;
  }>;
};

export function matchesInvoiceReceipt(invoice: MyobReceipt, approved: InvoicePayload) {
  const sent = approved.Lines.filter(line => line.Type === "Transaction");
  const received = invoice.Lines?.filter(line => line.Type === "Transaction");
  const close = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 0.00001;
  return invoice.Number === approved.Number &&
    invoice.Customer?.UID?.toLowerCase() === approved.Customer.UID.toLowerCase() &&
    invoice.CustomerPurchaseOrderNumber === approved.CustomerPurchaseOrderNumber &&
    invoice.IsTaxInclusive === false &&
    received?.length === sent.length && sent.every((line, index) => {
      const actual = received[index];
      return actual.Description?.trim() === line.Description.trim() &&
        actual.Item?.UID?.toLowerCase() === line.Item.UID.toLowerCase() &&
        actual.TaxCode?.UID?.toLowerCase() === line.TaxCode.UID.toLowerCase() &&
        close(actual.ShipQuantity ?? actual.UnitCount, line.ShipQuantity) &&
        close(actual.UnitPrice, line.UnitPrice) && close(actual.Total, line.Total);
    });
}
