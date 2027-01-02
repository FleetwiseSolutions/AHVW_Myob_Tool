import type { Job } from "./features/jobs/jobsSlice";

export const JobMap = (jobType: string) => {
  switch (jobType) {
    case "OTHER":
      return "Other";
    case "C_SERVICE":
      return "C Service";
    case "A_SERVICE":
      return "A Service";
    case "B_SERVICE":
      return "B Service";
    default:
      return jobType;
  }
};

export const VehicleTypeMap = (vehicleType: string) => {
  switch (vehicleType) {
    case "A_TAUTLINER":
    case "ATAUTLINER":
      return "A Trailer Tautliner";
    case "B_TAUTLINER":
    case "BTAUTLINER":
      return "B Trailer Tautliner";
    case "AREFER":
      return "A Refrigerator Trailer";
    case "BREFER":
      return "B Refrigerator Trailer";
    case "TIPPER":
      return "Tipper Trailer";
    case "DOG":
      return "Dog Trailer";
    default:
      return vehicleType;
  }
};

// Preserve the existing invoice descriptions, date, vehicle and rounding rules.
export function billingSnapshot(job: Job) {
  return {
    jobId: job.id,
    customerId: job.customerId,
    vehicleId: job.vehicleId,
    customerName: job.Customer.name,
    jobDate: job.dateOut,
    vehicleRegistration: job.Vehicle.registration,
    customerJobDueDateType: job.Customer.jobDueDateType,
    customerBalanceDueDate: job.Customer.balanceDueDate,
    parts: job.JobPart.map(part => ({
      name: part.Part.manufacturingPartNumber,
      quantity: part.quantity,
      price: parseFloat(part.sellPrice.toFixed(2)),
      description: `${part.Part.invoiceDisplay} ${part.comments ? ` - ${part.comments}` : ""}`,
      Part: part.Part,
    })),
    jobType: JobMap(job.type),
    jobDescription: {
      registration: job.vehicleRegistration,
      fleetNo: job.Vehicle.fleetNo,
      odometer: job.odometer === 1 ? "N/A" : (job.odometer || "N/A"),
      vehicleType: VehicleTypeMap(job.Vehicle.type),
    },
    customerComments: job.inspectionComments,
  };
}

// Reject unusable numeric values or missing MYOB item links before an external write.
export function validBillingJob(job: Job): boolean {
  return !!job.Customer.name.trim() && Number.isFinite(Date.parse(job.dateOut)) &&
    job.JobPart.every(part => Number.isFinite(part.quantity) && Number.isFinite(part.sellPrice) &&
      Number.isFinite(part.quantity * part.sellPrice) &&
      typeof part.Part.myobAccountUID === "string" && !!part.Part.myobAccountUID.trim());
}

export type InvoiceLine = {
  id: string;
  description: string;
  quantity: number;
  price: number;
  item: string;
  subtotal: number;
  fitting?: boolean;
  income?: "parts" | "service";
  actualMinutes?: number;
  standardPerUnit?: number;
  standardTotal?: number;
  invoiceHours?: number;
  type?: string;
};

const rounded = (amount: number, precision: number) => Number(amount.toFixed(precision));
const validNonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export function invoiceReview(job: Job) {
  const billing = billingSnapshot(job);
  const review = job.billingReview;
  if (!review || !job.Customer.name.trim() || !Number.isFinite(Date.parse(job.dateOut))) {
    throw new Error("Job billing data is incomplete.");
  }
  if (job.JobPart.length === 0) throw new Error("Add invoice lines before creating an invoice.");
  const lines: InvoiceLine[] = [];
  function append(line: Omit<InvoiceLine, "subtotal">) {
    if (!line.item?.trim() || !Number.isFinite(line.quantity) || !Number.isFinite(line.price) ||
        !Number.isFinite(line.quantity * line.price) || !line.description.trim()) {
      throw new Error("Check invoice descriptions, quantities, prices and MYOB item mappings.");
    }
    lines.push({...line, subtotal: rounded(line.price * line.quantity, 2)});
  }
  const legacyTimeLines: string[] = [];
  for (const [index, part] of job.JobPart.entries()) {
    const original = billing.parts[index];
    const item = part.Part.myobAccountUID ?? "";
    const timing = review.lines[part.id];
    // Hourly rate records are labour even when their catalogue type is Physical Part.
    const labourRate = ["Service Hours", "Service Hours Truck"].includes(original.name.trim());
    const classification = timing?.approvedType ??
      (!review.optionOne && timing?.catalogueReviewed ? timing.catalogueType : null);
    const income = labourRate || classification === "Fixed Charge Repair" ||
      classification === "Other Repair" || classification === "Service Hours Summary"
      ? "service" as const : classification === "Physical Part" ? "parts" as const : undefined;
    const legacy = {id: part.id, description: original.description, quantity: original.quantity, price: original.price, item, income};
    // A variable repair is a single hourly service, including on mixed jobs.
    // Its saved sell price freezes the catalogue rate at selection time.
    if (classification === "Other Repair") {
      const actualMinutes = timing?.actualMinutes ?? NaN;
      // Older completed jobs stored billed hours as quantity before time-based billing.
      const useRecorded = !review.optionOne && timing?.approvedType == null &&
        timing?.catalogueReviewed && timing.invoiceHours == null && actualMinutes === 0 &&
        (job.status === "COMPLETED" || job.status === "CASH") && original.quantity > 0;
      if (useRecorded) legacyTimeLines.push(original.name);
      const invoiceHours = rounded(useRecorded ? original.quantity : (timing?.invoiceHours ?? actualMinutes / 60), 4);
      if (!validNonnegative(actualMinutes) || !validNonnegative(invoiceHours) ||
          (invoiceHours === 0 && timing?.invoiceHours !== 0)) {
        throw new Error("Record time or set an explicit invoice hours override for " + original.name + ".");
      }
      if (!validNonnegative(original.price) || original.price <= 0) {
        throw new Error("Review the saved hourly rate for " + original.name + ".");
      }
      const variable = {...legacy, type: classification, actualMinutes, standardTotal:0, standardPerUnit:0,
        quantity:invoiceHours, invoiceHours, item:review.optionOne ? review.rateItem || "" : item};
      if (invoiceHours === 0) lines.push({...variable, subtotal:0});
      else append(variable);
      continue;
    }
    if (!review.optionOne) {
      append({...legacy, actualMinutes: timing?.actualMinutes, standardPerUnit: timing?.standardPerUnit,
        standardTotal: timing ? timing.standardPerUnit * part.quantity : undefined});
      continue;
    }
    if (!timing || !validNonnegative(timing.standardPerUnit) || !validNonnegative(timing.actualMinutes) ||
        !validNonnegative(part.sellPrice) || !validNonnegative(part.quantity) || part.quantity === 0 ||
        timing.invoiceHours !== null && !validNonnegative(timing.invoiceHours)) {
      throw new Error("Check the quantities, prices and timing for each Option 1 job line.");
    }
    const type = timing.approvedType;
    if (type !== "Physical Part" && type !== "Fixed Charge Repair") {
      throw new Error("Review every job line in Management before using Option 1. Service Hours Summary is reserved for Option 2.");
    }
    const actual = timing.actualMinutes / 60;
    const standardTotal = part.quantity * timing.standardPerUnit;
    const metrics = {actualMinutes: timing.actualMinutes, standardPerUnit: timing.standardPerUnit, standardTotal, type};
    const invoiceHours = rounded(timing.invoiceHours ?? Math.max(standardTotal, actual), 4);
    {
      const description = type === "Physical Part"
        ? [(part.Part.invoiceDisplay || original.name).trim(), [original.name,part.comments].filter(Boolean).join(" | ")].join("\n")
        : original.description;
      append({...legacy, ...metrics, description});
    }
    if (type === "Physical Part" && invoiceHours > 0) {
      if (!validNonnegative(review.rate) || review.rate === 0 || !review.rateItem?.trim()) {
        throw new Error("Select a mapped hourly labour item and rate in Management.");
      }
      append({id:part.id + ":fitting",description:"Fitting labour - " + original.name,
        quantity:invoiceHours,price:rounded(review.rate,2),item:review.rateItem,
        income:"service",fitting:true,invoiceHours});
    } else if (type === "Physical Part") {
      lines[lines.length - 1].invoiceHours = 0;
    }
  }
  const customerLines = lines.filter(line => line.type !== "Other Repair" || line.invoiceHours !== 0);
  if (customerLines.length === 0) throw new Error("This job has no chargeable invoice lines.");
  const subtotal = rounded(customerLines.reduce((sum, line) => sum + line.subtotal, 0), 2);
  const gst = rounded(subtotal * 0.1, 2);
  return {
    billing, lines, customerLines, legacyTimeLines, subtotal, gst, total: rounded(subtotal + gst, 2),
    optionOne: review.optionOne, unallocatedMinutes: review.unallocatedMinutes,
    actualMinutes: lines.reduce((sum, line) => sum + (line.actualMinutes ?? 0), 0),
    standardTotal: lines.reduce((sum, line) => sum + (line.standardTotal ?? 0), 0),
    invoiceHours: lines.reduce((sum, line) => sum + (line.invoiceHours ?? 0), 0),
    fixedTotal: rounded(lines.filter(line => line.type === "Fixed Charge Repair").reduce((sum, line) => sum + line.subtotal, 0), 2),
  };
}
