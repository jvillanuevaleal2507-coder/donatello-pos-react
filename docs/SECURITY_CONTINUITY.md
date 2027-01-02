# Ventas Donatello — continuidad y respuesta ante incidentes
## Alcance operativo
No confundir el código archivado de GitHub con un respaldo de datos. Este repositorio no es un lugar para contraseñas, datos de ventas, usuarios, copias SQL, fotografías privadas ni secretos. La comprobación de credenciales de CI es heurística; no sustituye una inspección del historial Git ni la revisión de accesos en las consolas.

## Señales de seguridad del POS
Desde **Resumen**, administradores activos con segundo factor y sesión vigente pueden consultar cuatro recuentos privados:
- Cualquier cambio de permisos o comisiones durante las últimas 24 horas.
- Cinco o más eliminaciones de productos en una hora.
- Uno o más administradores que alcanzaron la cuota Atlas en las últimas 24 horas.

Se muestran avisos en el POS mientras está abierto, con actualización cada cinco minutos cuando está visible. Un aviso no demuestra actividad maliciosa; puede reflejar trabajo legítimo. No bloquea la caja. No contiene IDs de usuario, IP, teléfonos, importes ni valores de clientes. No recoge intentos fallidos de login ni envía correo, WhatsApp o alertas fuera del POS. Las alertas de Auth se revisan por separado en Supabase Logs. Si falla la consulta, Resumen muestra que no está disponible.

Si detectas un cambio no reconocido: deja de usar el dispositivo sospechoso; avisa al propietario; revisa sesiones y auditoría privada desde una cuenta autorizada; concilia ventas y apartados; revoca únicamente las sesiones comprometidas; cambia las credenciales afectadas y verifica los permisos. No borres registros de evidencia ni restaures producción por una alerta aislada.

## Custodia de credenciales
Las variables VITE_* son públicas por diseño. Solo URL y clave pública de Supabase deben estar en el frontend. El código del backend usa secretos de proveedores mediante variables de entorno de Vercel, y las funciones Edge usan la configuración de Supabase; nunca almacenar los valores en Git, documentos, capturas, tickets, chat, artefactos de Actions o logs.
- Revisar cada 90 días propietarios, colaboradores, tokens y aplicaciones conectadas, así como la separación de entornos. Usar MFA y contraseñas únicas de un gestor.
- Rotar de inmediato si una clave se filtra, se pierde un dispositivo o se retira quien tenía acceso. No rotar por impulso sin una prueba y plan de reversión.
- Para OpenAI/SerpAPI: inventariar entornos y funciones consumidores; generar una nueva clave restringida en el proveedor; actualizar configuración sin imprimir valores; validar el entorno de prueba y luego producción; revocar la antigua cuando no haya consumidores. No efectuar llamadas reales de pago en una prueba no autorizada.
- Para Supabase: distinguir clave pública de la privilegiada, tokens de gestión y claves de firma. Inventariar POS, catálogo, capturista, Edge Functions, webhooks, conexiones y sesiones antes de un cambio. No sustituir la clave de firma ni borrar sesiones en masa sin ventana aprobada.
- Para Meta: revisar el webhook y las funciones que comparten el secreto de aplicación, token de verificación y token de acceso. Coordinar el cambio con revalidación en Meta; nunca desactivar la firma como solución. Mantener el webhook de producción operativo.
- Ante exposición en un repositorio público, revocar/rotar primero y después coordinar la limpieza del historial; eliminar el archivo actual no revoca una clave ya copiada.

## Política propuesta de respaldo
Objetivo de recuperación de datos (RPO): máximo 24 h (respaldo tras cierre diario, además de antes de cambios críticos). Objetivo de tiempo (RTO): 4 h, sujeto a un simulacro completo. Conservar siete copias diarias y cuatro semanales; revisar capacidad y borrar únicamente copias vencidas verificadas con autorización. Mantener al menos una copia cifrada fuera del equipo de caja. Esta política no crea un servicio de backup ni acredita haber exportado producción.

### Base de datos
1. Preparar un equipo confiable con el destino cifrado y una segunda copia protegida. No guardar archivos temporales en el repositorio, carpeta sincronizada sin cifrar, carpeta pública o chat. El propietario conserva la contraseña/clave de recuperación fuera del mismo disco.
2. Seguir la guía oficial de Supabase, [Backup and Restore using the CLI](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore). Instalar CLI y Docker, verificar las opciones con `supabase db dump --help` y usar la conexión directa o session pooler del proyecto correcto desde el Dashboard. No cambiar la contraseña de la base de datos solo para hacer una copia; solicitar una ventana si no se conoce. No copiar cadenas de conexión a Git, historial de terminal ni chat.
3. Guardar exportaciones independientes de roles (`--role-only`), esquema y datos (`--data-only --use-copy`), siguiendo las exclusiones de Storage de la versión de CLI que indique la guía oficial. Capturar por separado los cambios personalizados de políticas/triggers de Auth y Storage, el historial de migraciones y configuración de extensiones. Los datos incluyen hashes, posibles factores MFA, sesiones y otros datos sensibles; no deben quedar fuera del destino cifrado.
4. Mantener aparte, en el gestor de secretos del propietario, las credenciales necesarias para reconfiguración (Vault/Edge, Vercel, Meta, proveedores). No exportarlas a un ZIP de código. La restauración de Vault/columnas cifradas puede requerir la clave de cifrado original: verificar mientras el proyecto exista.
5. Crear un manifiesto local con fecha UTC, proyecto, versión de CLI y commit de cada aplicación, tamaño, hash SHA-256 y recuentos de tablas. Verificar lectura y checksum de las copias; no confundirlo con una restauración probada.

### Fotografías
Exportar ambos buckets de productos (product-images y atlas-product-images) usando Storage o un cliente compatible S3 desde la cuenta autorizada; confirmar las opciones en [Download Objects](https://supabase.com/docs/guides/storage/management/download-objects). Guardar rutas originales, tipo, tamaño y hash de cada objeto; comparar recuentos con el proyecto. El dump SQL contiene metadatos de Storage, no el archivo de imagen. Las claves S3, si fueran necesarias, se generan y protegen localmente; no se incorporan a scripts ni al repositorio.

### Código y configuración
El workflow Backup Source Snapshot archiva únicamente el árbol Git y verifica el ZIP y su checksum. Puede iniciarse manualmente en Actions; los artefactos caducan a 30 días. No ejecuta un dump de Supabase. Conservar también copia independiente de las tres aplicaciones y funciones Edge efectivamente desplegadas, y un inventario no secreto de configuraciones de Auth, dominios, webhooks, RLS y permisos de acceso.
 
### Restauración
Nunca probar sobre producción. Ensayar primero con datos ficticios en PostgreSQL/Supabase aislado; para recuperar una copia real, usar un entorno aislado sin webhooks de WhatsApp, sin proveedores de pago, sin dominios de producción, con conexiones limitadas y autorización expresa si implica cargos. Verificar recuentos e integridad de inventario, ventas y apartados; probar RLS y roles (incluido capturista), MFA, sesión revocada, checkout idempotente, permisos de fotos, configuración de funciones y reconciliación. Revisar y revocar las sesiones restauradas antes de abrir el entorno. Reconfigurar secretos y Storage por separado. Registrar tiempo real del simulacro y aprobar el corte antes de redirigir los dominios. No sobrescribir producción con archivos desactualizados.

## Control de operación
La protección automática de contraseñas filtradas de Supabase requiere un plan de pago; no se habilita sin permiso. Los límites nativos de Auth y CAPTCHA deben verificarse desde la consola correcta y probarse con ambos tipos de acceso antes de alterarlos. No confundir la cuota de Atlas con un límite de login.
