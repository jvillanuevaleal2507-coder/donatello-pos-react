// Client-side UX lock only. Revocation and permissions are enforced separately
// by Supabase using the verified token's session_id.
export const POS_IDLE_MS = 30 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function posSessionId(token) {
  try {
    const payload=String(token).split(".")[1];
    const claims=JSON.parse(atob(payload.replace(/-/g,"+").replace(/_/g,"/")));
    return uuid.test(claims.session_id) ? claims.session_id : null;
  } catch { return null; }
}

// No token or customer information is kept in this record. A session's
// deadline persists across token refresh, tab sleep and reload, and is shared
// between tabs of that same session. A different login gets a different ID.
export function createPosIdleMonitor({sessionId, storage, now=Date.now, timeout=POS_IDLE_MS, onExpire}) {
  if (!uuid.test(sessionId)) throw new Error("Invalid session identifier");
  const key="donatello.pos.idle."+sessionId;
  let localLast=now(), expired=false;
  function load() {
    try {
      const value=storage?.getItem(key);
      if (value==="expired") return {expired:true};
      const time=Number(value);
      return value && Number.isFinite(time) && time>0 ? {time} : {};
    } catch { return {}; }
  }
  function persist(value) {
    try { storage?.setItem(key,String(value)); } catch { /* in-memory lock still works */ }
  }
  const saved=load();
  if (saved.time!==undefined) localLast=Math.min(saved.time,now());
  else if (!saved.expired) persist(localLast);

  function expire() {
    if (expired) return;
    expired=true;
    persist("expired");
    onExpire();
  }
  function check() {
    if (expired) return 0;
    const state=load(), time=now();
    if (state.expired) { expire(); return 0; }
    if (state.time!==undefined) localLast=Math.max(localLast,Math.min(state.time,time));
    // Evaluate expiration before recording ANY activity (including the first
    // click after a laptop wakes up).
    const remaining=timeout-(time-localLast);
    if (remaining<=0) { expire(); return 0; }
    return remaining;
  }
  function activity() {
    if (!check()) return 0;
    const current=now();
    // Do not write storage on every pointermove.
    if (current-localLast>=1000) { localLast=current; persist(current); }
    return timeout-(current-localLast);
  }
  return {key,check,activity};
}
