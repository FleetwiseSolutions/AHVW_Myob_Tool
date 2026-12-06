"use client";
import { useState, type FormEvent } from "react";
export default function AHVWAdminLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const res = await fetch("/api/admin/login", {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({email,password}), cache:"no-store"});
      const data = await res.json();
      if (!res.ok) { setError(data.error || "Login unsuccessful"); return; }
      setPassword(""); window.location.reload();
    } catch { setError("Login unavailable"); }
    finally { setBusy(false); }
  }
  return <main className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
    <form onSubmit={login} className="w-full max-w-sm space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold text-slate-900">AHVW administrator</h1>
      <p className="text-sm text-slate-600">Sign in to the MYOB Invoice Tool.</p>
      <label className="block text-sm font-medium">Email<input className="mt-1 block w-full rounded border p-2" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} /></label>
      <label className="block text-sm font-medium">Password<input className="mt-1 block w-full rounded border p-2" type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} /></label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button disabled={busy} className="w-full rounded bg-indigo-600 px-4 py-2 text-white disabled:opacity-50">{busy?"Signing in…":"Sign in"}</button>
      <p className="text-xs text-slate-500">No public registration. Sign in again when your session expires.</p>
    </form>
  </main>;
}
