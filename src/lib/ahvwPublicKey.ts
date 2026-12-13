// Server-side public API key selection. Never use a service-role or secret key.
export function selectPublicKey(publishable?: string, legacy?: string): string {
  if (publishable !== undefined && publishable !== "") {
    if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishable)) throw new Error("Invalid publishable API key configuration");
    return publishable;
  }
  if (!legacy) throw new Error("Public API key missing");
  const sections = legacy.split(".");
  if (sections.length !== 3) throw new Error("Legacy anon key required");
  try {
    if (JSON.parse(Buffer.from(sections[1], "base64url").toString("utf8")).role !== "anon") throw new Error();
  } catch { throw new Error("Legacy anon key required"); }
  return legacy;
}
