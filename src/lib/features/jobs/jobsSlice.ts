import { createSlice, createAsyncThunk, PayloadAction } from "@reduxjs/toolkit";

export interface Customer {
  id: string;
  name: string;
  jobDueDateType: string | null;
  balanceDueDate: number | null;
}

export interface Part {
  id: string;
  manufacturingPartNumber: string;
  myobAccountUID: string | null;
  invoiceDisplay: string;
}

export interface Vehicle {
  id: string;
  registration: string;
  type: string;
  fleetNo: string | null;
}

export interface JobPart {
  id: string;
  jobId: string;
  partId: string;
  quantity: number;
  sellPrice: number;
  comments: string | null;
  Part: Part;
}

export interface BillingLineReview {
  approvedType: string | null;
  catalogueType?: string;
  catalogueReviewed?: boolean;
  standardPerUnit: number;
  actualMinutes: number;
  invoiceHours: number | null;
}

export interface BillingReview {
  optionOne: boolean;
  rate: number | null;
  rateItem: string | null;
  unallocatedMinutes: number;
  attemptNumber: string | null;
  lines: Record<string, BillingLineReview>;
}

export interface Job {
  id: string;
  type: string;
  vehicleId: string;



  status: string;
  odometer: number | null;

  customerId: string;
  dateIn: string;
  dateOut: string;

  inspectionComments: string | null;
  invoiceComments: string | null;
  serviceComments: string | null;
  serviceString: string;

  vehicleRegistration: string;

  Customer: Customer;
  Vehicle: Vehicle;
  JobPart: JobPart[];
  billingReview?: BillingReview;

  invoiceId: string | null;
}

export interface JobState {
  jobs: Job[];
  selectedJob: Job | null;
  status: "idle" | "loading" | "succeeded" | "failed";
  error: string | null;
}

const initialState: JobState = {
  jobs: [],
  selectedJob: null,
  status: "idle",
  error: null,
};

// Async thunk to fetch jobs
export const fetchJobs = createAsyncThunk<Job[], void>(
  "jobs/fetchJobs",
  async () => {
    const response = await fetch("/api/admin/jobs", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data)) throw new Error(data?.error || "Failed to fetch jobs");
    return data as Job[];
  }
);

const jobSlice = createSlice({
  name: "jobs",
  initialState,
  reducers: {
    setSelectedJob: (state, action: PayloadAction<Job | null>) => {
      state.selectedJob = action.payload;
    },
    markInvoiceSaved: (state, action: PayloadAction<{id:string; invoiceId:string}>) => {
      const {id,invoiceId}=action.payload;
      const index=state.jobs.findIndex(job=>job.id===id);
      if(index!==-1) state.jobs[index]={...state.jobs[index],invoiceId,status:"INVOICED"};
      if(state.selectedJob?.id===id) state.selectedJob={...state.selectedJob,invoiceId,status:"INVOICED"};
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchJobs.pending, (state) => {
        state.status = "loading";
        state.error = null;
      })
      .addCase(fetchJobs.fulfilled, (state, action: PayloadAction<Job[]>) => {
        state.status = "succeeded";
        state.jobs = action.payload;
        if (state.selectedJob) {
          const selectedId = state.selectedJob.id;
          state.selectedJob = action.payload.find(job => job.id === selectedId) ?? null;
        }
      })
      .addCase(fetchJobs.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error.message || "Failed to fetch jobs";
      });
  },
});

export const { setSelectedJob, markInvoiceSaved } = jobSlice.actions;
export default jobSlice.reducer;
