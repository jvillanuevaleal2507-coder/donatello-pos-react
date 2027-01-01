# Donatello POS — preparación MFA TOTP

**No activar en producción todavía.** La rama contiene una UI opt-in, guardas
de servidor y scripts SQL en staged/ que no se ejecutan como migraciones.

- VITE_POS_REQUIRE_ADMIN_MFA=true: activa UI de configuración y verificación
  sólo para administradores activos; no concede nuevo acceso a operadores.
- POS_REQUIRE_ADMIN_MFA=true: exige AAL2 en API de Atlas y por separado en
  la Edge Function de control de WhatsApp. No afecta el webhook entrante.
- La autorización efectiva de PostgreSQL exige AAL2 sólo al ejecutar el
  script staged/pos_admin_mfa_cutover.sql. Mantiene membresía visible para que
  se pueda configurar MFA; intersecta las políticas existentes (no crea
  permisos), no afecta lectura pública del catálogo y conserva comprobaciones
  de administrador de los RPC financieros. Detecta deriva y aborta
  transaccionalmente si hay un administrador activo sin TOTP ya verificado.
- No se almacenan claves TOTP ni códigos en localStorage, logs o backend de
  aplicación. El usuario debe guardar acceso a su aplicación autenticadora.
  En caso de pérdida, el dueño verificado realiza recuperación desde Supabase,
  sin ofrecer omisión de MFA por contraseña.

## Secuencia de pruebas y lanzamiento
1. Pruebas unitarias y SQL sintéticas de CI; validar además en Supabase Auth
   aislado con administradores ficticios (enrolar, verificar código válido e
   inválido, cerrar sesión, reabrir, pérdida del factor y recuperación).
2. Verificar visualización móvil/escritorio y no exposición previa a MFA.
   Pruebas reales de rollovers de sesión, recuperación del carrito pendiente,
   ventas, apartados, Atlas y WhatsApp, sin tocar datos reales.
3. Revisar todos los administradores y confirmar que cada uno tiene acceso
   probado al autenticador y recuperación. Validar las definiciones, roles,
   grants, políticas y avisos de Supabase antes de cualquier cambio.
4. Sólo tras autorización de producción: publicar frontend y funciones
   compatibles, habilitar UI, enrolar a los administradores y comprobar acceso
   AAL2. En ventana acordada, con caja conciliada, exigir AAL2 en API y Edge y
   aplicar el SQL productivo revisado en una transacción. Verificar AAL1
   denegado y AAL2 permitido, sin registrar ventas duplicadas.
5. En emergencia y con autorización, usar script staged/pos_admin_mfa_rollback.sql
   si las definiciones no han derivado; devolver flags a configuración aprobada.
   El rollback no borra factores ni datos.

CAPTCHA, passkeys, cambio de claves, acceso de propietarios de la plataforma y
configuración en dashboard son un siguiente paso; no fueron cambiados aquí.
