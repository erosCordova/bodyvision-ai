# Consentimientos por Gmail API

El backend alojado utiliza OAuth 2.0 con el alcance mínimo `https://www.googleapis.com/auth/gmail.send`. No solicita acceso a la bandeja de entrada. Solo el remitente necesita autorizar la aplicación; los destinatarios no necesitan iniciar sesión con Google.

## Configuración de una cuenta remitente de prueba

1. Crear/seleccionar un proyecto propio en Google Cloud, habilitar Gmail API y configurar Google Auth Platform (audiencia externa de prueba, correo remitente como usuario de prueba).
2. Crear un cliente OAuth de tipo aplicación web, con URI de redirección autorizada `https://developers.google.com/oauthplayground`.
3. En OAuth Playground, abrir configuración, seleccionar Use your own OAuth credentials, introducir el ID y secreto del cliente y solicitar acceso offline con el alcance gmail.send. Autorizar exclusivamente la cuenta remitente y cambiar el código por tokens.
4. Guardar directamente en el entorno privado del backend Render: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER (dirección de la cuenta autorizada). No guardar secretos en GitHub ni en el frontend. Eliminar el URI de Playground cuando ya no sea necesario.
5. Probar el flujo con un expediente sintético, destinatario que consiente recibir la solicitud y una dirección accesible.

Los tokens de actualización de aplicaciones externas en modo Testing con este alcance normalmente vencen después de siete días. Para un despliegue sostenido, revisar el estado de publicación y los requisitos de verificación de Google. Gmail impone límites de envío. El sistema conserva los límites por expediente y organización, la confirmación de permiso de contacto, el token de un solo uso, la caducidad de 24 horas y el bloqueo de datos corporales hasta la respuesta. El ID devuelto por Gmail acredita aceptación por la API, no entrega final. No está habilitado para datos clínicos reales.

Resend ya no se utiliza en tiempo de ejecución; revocar su clave expuesta y retirar su configuración antigua de Render.
