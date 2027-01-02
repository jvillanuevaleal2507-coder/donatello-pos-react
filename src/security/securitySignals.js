// Only aggregate counts from the private, live-session-guarded RPC are accepted.
export function readSecuritySignals(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.checked_at !== "string" || !Number.isFinite(Date.parse(value.checked_at))) {
    return null;
  }
  const names = ["role_changes", "fee_changes", "product_deletions", "quota_limited_accounts"];
  const result = { checked_at: value.checked_at };
  for (const key of names) {
    if (!Number.isSafeInteger(value[key]) || value[key] < 0) return null;
    result[key] = value[key];
  }
  return result;
}

export function securityNotices(signals) {
  if (!signals) return [];
  const messages = [];
  if (signals.role_changes > 0) messages.push("Cambios de permisos en las últimas 24 horas.");
  if (signals.fee_changes > 0) messages.push("Cambios de comisiones en las últimas 24 horas.");
  if (signals.product_deletions >= 5) messages.push("Cinco o más productos eliminados en la última hora.");
  if (signals.quota_limited_accounts > 0) messages.push("Atlas alcanzó el límite de solicitudes en las últimas 24 horas.");
  return messages;
}
