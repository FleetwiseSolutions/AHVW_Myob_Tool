"use client";
import { useState } from "react";
export default function AHVWAdminLogout() {
  const [busy,setBusy]=useState(false);
  async function logout(){
    setBusy(true);
    try { const res=await fetch("/api/admin/logout",{method:"POST",cache:"no-store"}); if(!res.ok) throw new Error(); window.location.reload(); }
    catch { alert("Logout could not be confirmed. Try again."); setBusy(false); }
  }
  return <button type="button" disabled={busy} onClick={logout} className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700">Sign out of AHVW</button>;
}
