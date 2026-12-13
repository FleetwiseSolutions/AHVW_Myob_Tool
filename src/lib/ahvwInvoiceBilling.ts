import type { Job } from "./features/jobs/jobsSlice";

export const JobMap = (jobType: string) => {
  switch (jobType) {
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
    case "ATAUTLINER":
      return "A Trailer Tautliner";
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
