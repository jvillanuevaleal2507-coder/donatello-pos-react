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

## Previsualización privada para registrar el factor real

- Configurar `VITE_POS_REQUIRE_ADMIN_MFA=true` exclusivamente en Preview de
  `security/donatello-block-1`; no habilitar el flag de producción ni el SQL.
- La vista previa usa la cuenta Auth real: confirmar identidad y no tener ventas
  o apartados en curso, pues verificar el primer factor revoca las otras
  sesiones de esa cuenta. No registrar movimientos desde la vista previa.
- El propietario registra el TOTP directamente en su autenticador, sin enviar
  el QR, la clave ni el código por chat. Usar un método seguro de respaldo del
  autenticador y comprobar que conserva su acceso.
- Salir y volver a entrar a la vista previa, verificando el segundo factor con
  un código nuevo. Confirmar la operación al responsable técnico; verificar
  luego la existencia del factor en Auth con una consulta agregada de sólo
  lectura. No exigir AAL2 en producción hasta aprobar ese acceso, recuperación,
  estado de caja y la ventana de corte.

## Registro voluntario desde el dominio habitual

La ruta `/?activar-mfa=1` habilita la misma UI de enrolamiento/verificación
para un administrador autenticado, incluso con el flag obligatorio apagado.
No concede permisos ni deshabilita un flag obligatorio. Sin el parámetro,
la operación habitual no cambia. Tras salir de la sesión, volver a abrir la
misma URL para comprobar el challenge con el código siguiente. No registrar
ventas o apartados durante el proceso. La obligatoriedad en backend continúa
pendiente de verificar el acceso y la recuperación del propietario.

## Activación autorizada de producción — 31 dic 2026

Se confirmó un administrador activo con TOTP verificado, una prueba real del
challenge tras volver a iniciar sesión y cero reservas de pago pendientes en
la inspección de corte. Las ocho definiciones RPC coincidieron con los hashes
esperados. La versión anterior del POS permanece disponible para rollback.

1. Variables Production `VITE_POS_REQUIRE_ADMIN_MFA=true` y
   `POS_REQUIRE_ADMIN_MFA=true`; recompilar desde el branch main. Verificar el
   dominio productivo y que el administrador puede entrar con AAL2.
2. Comprobar reservas de nuevo al momento del cambio. Aplicar SQL de corte con
   timeout de bloqueo y transacción, verificar políticas/RPC y asesor de seguridad.
3. El control administrativo de WhatsApp requiere AAL2 en la función desplegada;
   conservar exactamente la versión activa y su configuración de JWT, no tocar
   el webhook de mensajes. Confirmar funcionando desde el POS.
4. Si hay una regresión, revertir primero las políticas/RPC con el SQL de
   rollback revisado, restaurar la versión anterior de la función administrativa
   si se modificó y después revertir flags y despliegue de Vercel. No borrar
   factores verificados ni perder movimientos. El catálogo público permanece sin MFA.
