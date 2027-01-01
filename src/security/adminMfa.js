// The UI gate is for usability. It is not an authorization boundary; the
// corresponding RLS, RPC and server checks must be activated at cutover.
export async function evaluateAdminMfa(client, session) {
  const userId = session?.user?.id;
  const token = session?.access_token;
  if (!userId || !token) return { state: "error" };
  try {
    const { data: identity, error: identityError } = await client.auth.getUser(token);
    if (identityError || identity?.user?.id !== userId) return { state: "error" };
    const { data: membership, error: memberError } = await client.from("pos_authorized_users")
      .select("role,active").eq("user_id", userId).maybeSingle();
    if (memberError) return { state: "error" };
    // Do not grant new rights or change existing capture/operator permissions.
    // Existing database permissions continue to constrain non-admin sessions.
    if (membership?.active !== true || membership?.role !== "admin") return { state: "allowed" };
    const { data: aal, error: aalError } = await client.auth.mfa.getAuthenticatorAssuranceLevel(token);
    if (aalError || !aal) return { state: "error" };
    if (aal.currentLevel === "aal2") return { state: "allowed" };
    if (aal.currentLevel !== "aal1") return { state: "error" };
    const { data: factors, error: factorsError } = await client.auth.mfa.listFactors();
    if (factorsError || !Array.isArray(factors?.totp)) return { state: "error" };
    const verified = factors.totp.filter(f => f.status === "verified" && f.id);
    if (verified.length) return { state: "verify", factors: verified.map(f=>({ id:f.id, name:f.friendly_name || "Autenticador" })) };
    // If a verified factor of another type already exists, don't offer
    // enrollment from an AAL1 session as an alternate way around it.
    if (aal.nextLevel === "aal2" || factors.all?.some(f=>f.status==="verified")) return { state: "recovery" };
    if (aal.nextLevel !== "aal1") return { state: "error" };
    return { state: "enroll" };
  } catch { return { state: "error" }; }
}

export function validTotp(code) { return /^\d{6}$/.test(String(code)); }

// Enrollment is opt-in until the operator has verified access. The mandatory
// deployment flag always wins; a URL parameter can never disable it.
export function shouldCheckAdminMfa(required, search = "") {
  return required === true || new URLSearchParams(search).get("activar-mfa") === "1";
}

// TOTP enrollment is usable even if the browser cannot render a QR. The
// manual key is returned by Auth; it must never be persisted or logged.
export function readTotpEnrollment(data) {
  const secret = data?.totp?.secret;
  if (!data?.id || typeof secret !== "string" || !secret.trim()) throw new Error("TOTP enrollment unavailable");
  return {id:data.id,secret,uri:typeof data.totp.uri === "string" ? data.totp.uri : null};
}

export async function optionalTotpQr(uri, renderSvg) {
  if (!uri || !uri.startsWith("otpauth://totp/")) return null;
  try {
    const svg = await renderSvg(uri);
    return typeof svg === "string" && svg.startsWith("<svg")
      ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) : null;
  } catch { return null; }
}

// An interrupted registration can reserve even an empty friendly name.
// Use a distinct display name on every new attempt; never remove a factor
// automatically (another device may be using it).
export function newTotpEnrollmentOptions() {
  const suffix = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2,10)}`;
  return {factorType:"totp",issuer:"Ventas Donatello",friendlyName:`Donatello POS ${suffix}`};
}

// One numeric field drives all six visual cells, including paste/autofill.
export function normalizeTotpCode(value) {
  return String(value ?? "").replace(/[^0-9]/g, "").slice(0, 6);
}

// Trigger only on a new complete value, never from a render or a failed
// response. Manual submit remains available for intentional retries.
export function shouldAutoSubmitTotp(previous, next) {
  return next !== previous && validTotp(next);
}

// Synchronous lock prevents auto-submit, Enter and the manual button from
// starting parallel challenges before React can render the busy state.
export function lockTotpVerification(pending, factor, code) {
  if (pending.current || !factor || !validTotp(code)) return false;
  pending.current = true;
  return true;
}
