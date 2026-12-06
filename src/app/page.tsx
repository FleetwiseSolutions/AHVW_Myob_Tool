import Sidebar from "../components/Sidebar";
import JobDetails from "../components/JobDetails";

import AHVWAdminLogin from "@/components/AHVWAdminLogin";
import { verifiedAdmin } from "@/lib/ahvwAdmin";
export const dynamic = "force-dynamic";
export default async function Home() {
  if (!(await verifiedAdmin())) return <AHVWAdminLogin />;
  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar />
      <main className="flex-1 overflow-y-auto">
        <JobDetails />
      </main>
    </div>
  );
}