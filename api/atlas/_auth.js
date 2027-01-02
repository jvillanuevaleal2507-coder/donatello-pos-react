async function supabaseRequest(path, accessToken, method = "GET") {
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) throw new Error("Supabase server auth is not configured.");

  return fetch(`${supabaseUrl}${path}`, {
    method,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    ...(method === "POST" ? { body: "{}" } : {}),
    signal: AbortSignal.timeout(5000),
  });
}

function reject(res, status, error) {
  res.status(status).json({ error });
  return null;
}

export async function requirePosUser(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const authorization = req.headers?.authorization;
  if (typeof authorization !== "string" || authorization.length > 8192 ||
      !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)) {
    return reject(res, 401, "No autenticado.");
  }
  const token = authorization.slice("Bearer ".length);

  try {
    const userResponse = await supabaseRequest("/auth/v1/user", token);
    if ([400, 401, 403].includes(userResponse.status)) return reject(res, 401, "Sesión inválida o vencida.");
    if (!userResponse.ok) return reject(res, 503, "No se pudo validar la sesión.");
    const user = await userResponse.json();
    if (typeof user?.id !== "string" || !user.id) return reject(res, 401, "Sesión inválida.");

    // Decode only after Supabase Auth validates this exact token.
    // AAL2 is mandatory, not controlled by a deployment flag.
    let claims;
    try {
      claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    } catch { claims = null; }
    if (claims?.sub !== user.id || claims?.aal !== "aal2") {
      return reject(res, 403, "Verifica tu segundo factor para usar Atlas.");
    }

    const params = new URLSearchParams({
      select: "user_id,role,active",
      user_id: `eq.${user.id}`,
      active: "eq.true",
      limit: "1",
    });
    const allowedResponse = await supabaseRequest(
      `/rest/v1/pos_authorized_users?${params.toString()}`, token,
    );
    if ([401, 403].includes(allowedResponse.status)) return reject(res, 403, "Sesión sin permiso para Atlas.");
    if (!allowedResponse.ok) return reject(res, 503, "No se pudo validar el permiso.");
    const allowed = await allowedResponse.json();
    const administrator = Array.isArray(allowed) && allowed.some(
      (membership) => membership?.user_id === user.id &&
        membership?.active === true && membership?.role === "admin"
    );
    if (!administrator) {
      return reject(res, 403, "Atlas solo está disponible para administradores autorizados.");
    }

    // Atomic, shared quota also rechecks live session, AAL2 and membership
    // in the database, before any external product/AI provider is called.
    const quotaResponse = await supabaseRequest("/rest/v1/rpc/donatello_atlas_allow_request", token, "POST");
    if ([401, 403].includes(quotaResponse.status)) return reject(res, 403, "Sesión sin permiso para Atlas.");
    if (quotaResponse.status === 429) {
      res.setHeader("Retry-After", "60");
      return reject(res, 429, "Demasiadas solicitudes. Intenta en un minuto.");
    }
    if (!quotaResponse.ok) return reject(res, 503, "Protección de Atlas temporalmente no disponible.");
    const quota = await quotaResponse.json();
    if (quota === false) {
      res.setHeader("Retry-After", "60");
      return reject(res, 429, "Demasiadas solicitudes. Intenta en un minuto.");
    }
    if (quota !== true) return reject(res, 503, "Protección de Atlas temporalmente no disponible.");
    return { user, authorization };
  } catch {
    // Never log bearer tokens, upstream payloads or customer data.
    console.error("Atlas auth or quota validation unavailable");
    return reject(res, 503, "No se pudo validar la sesión.");
  }
}
