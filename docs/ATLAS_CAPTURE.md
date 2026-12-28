# Captura restringida Atlas (Donatello)
No sustituye el POS, no usa service_role y no requiere una cuenta de administrador.
La migración se entrega cerrada (0 miembros activos); la identidad exclusiva se activó posteriormente mediante el procedimiento descrito abajo. No agregar al usuario Atlas a pos_authorized_users.
## Activación
1. Crear una identidad dedicada en Supabase Auth mediante su flujo normal de invitación/confirmación. No reutilizar cuenta admin.
2. El administrador agrega únicamente ese UUID a atlas_capture_private.members (active=true). Para revocar, cambiar active=false; no requiere esperar expiración del JWT.
3. Configurar en el entorno privado del cliente ATLAS_SUPABASE_PUBLISHABLE_KEY y ATLAS_CAPTURE_ACCESS_TOKEN (temporal), o ATLAS_CAPTURE_EMAIL y ATLAS_CAPTURE_PASSWORD. No enviarlos por chat, no ponerlos en Git, no usar una clave service_role. El conector de administración de Supabase no es un sustituto para la identidad limitada.
4. Probar desde ese cliente: quote y un alta expresamente autorizada, con fotografía real. Comprobar catálogo, QR, permisos denegados y revocación. El alta puede ser pública si el catálogo ya muestra productos con stock.
## Uso
Node 20+; sin instalaciones. `node scripts/atlas-capture.mjs quote 1500` devuelve el precio público usando la configuración de terminal del POS. Confirmar el precio antes de capturar.
`node scripts/atlas-capture.mjs capture entrada.json`, con un UUID estable (generar una sola vez por operación), nombre, categoría, costo total MXN, objetivo neto MXN, precio público aprobado, stock y hasta cuatro rutas de imágenes locales. Ejemplo ficticio:
```json
{"requestId":"8efe9046-d9ef-48ba-807f-26d979e41086","name":"Mesa de ejemplo","category":"Muebles","costMxn":1000,"targetNet":1500,"approvedPublicPrice":1600,"stock":1,"files":["/ruta/foto.jpg"]}
```
El precio del ejemplo es ilustrativo: reemplazarlo por el resultado de quote aprobado.
El servidor impide objetivo menor al 50% sobre costo, valida montos, stock, nombres, precio vigente, duplicados exactos normalizados por nombre y categoría e idempotencia por UUID. Códigos nuevos DON-A-... evitan interferir con el folio manual DON-... del POS. El QR existente usa texto del código. No se alteran políticas de ventas o inventario. El precio aprobado se almacena como precio público, no se suma otra comisión en caja.
Fotos: bucket público independiente, máximo 5 MiB por archivo, JPEG/PNG/WEBP, prefijo por identidad y UUID, solo alta (sin upsert ni borrado). Como en el catálogo, la URL es pública: no subir información privada. Si se suben archivos y falla el alta, pueden quedar huérfanos; la limpieza corresponde al administrador. La detección de duplicados no identifica modelos con nombres distintos ni cambia stock existente; ese caso requiere revisión manual.
Auditoría: atlas_capture_private.receipts conserva actor, UUID, datos y resultado sin acceso de lectura para la cuenta Atlas. Repetir exactamente la misma solicitud devuelve el mismo recibo en el servidor. El cliente puede pedir una cotización nueva si cambió configuración antes de un reintento con archivos.
## Pruebas
`node scripts/atlas-capture.test.mjs`.
`supabase/atlas-capture/002_rollback_security_tests.sql`: ejecutar después de migración únicamente en transacción reversible; simula identidad, altas y denegaciones y revierte filas de prueba (la secuencia de identidad puede avanzar). No se prueba aquí una sesión de Auth real ni carga binaria por HTTP.
## Pendientes de aceptación
- Mantener el acceso por enlace temporal a la identidad limitada; no usar SQL administrativo como si fuera el capturista.
- Verificar API HTTP real y una carga de foto real antes de usar en operación diaria. Revisar funcionamiento del catálogo en un producto nuevo.
- Datos comerciales ampliados (marca/modelo/descripción/referencia en atlas_product_intelligence) no se escriben en esta primera versión.
- No hay garantía de que herramientas de ChatGPT sean gratuitas o tengan acceso a una sesión persistente entre chats.

## Validación de la identidad real (28-dic-2026)
- Identidad exclusiva confirmada por correo y activada en la lista privada; no pertenece a pos_authorized_users.
- Inicio de sesión sin contraseña mediante enlace de un solo uso a la cuenta autorizada; la segunda autenticación funcionó sin crear otro usuario. Solicitar el enlace con create_user=false en siguientes sesiones; usar exclusivamente enlaces del proyecto y la identidad dedicada, nunca los de administradores. Usar el token de acceso solo durante la operación y cerrar sesión. No guardar tokens, enlaces, correos privados o contraseñas en GitHub.
- HTTP real: cotización objetivo neto MXN 1500 -> público MXN 1600 (200); ruta de foto propia permitida y ajena rechazada; consulta de ventas vacía; consulta de cobro rechazada 403; alta inválida rechazada 400. Sesiones cerradas 204. El inventario permaneció sin nuevas altas.
- Pendiente: primera alta real autorizada, carga de fotografías y verificación de catálogo. No se ha probado la disponibilidad del flujo de herramientas en cada conversación futura.
