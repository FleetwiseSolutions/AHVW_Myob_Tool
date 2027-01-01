import { createHmac } from "node:crypto";
import type { Job } from "./features/jobs/jobsSlice";

export function canSubmit(job: Job) {
  return ["IN_PROGRESS","COMPLETED","CASH"].includes(job.status) &&
    !job.invoiceId?.trim() && !!job.dateOut && !job.billingReview?.attemptNumber;
}

export function managementToken(secret: string, review: string, expires: number) {
  return createHmac("sha256", secret).update("management-v3:" + expires + ":" + review).digest("hex");
}
