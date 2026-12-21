# Panel del reel · campaña ThruPlay

Página estática (`index.html`) + dos funciones de Vercel que leen Meta con el token guardado en Vercel.

- `/api/report` → métricas de la campaña (gasto, ThruPlays, alcance, retención, evolución diaria) y del reel. Cache 5 min.
- `/api/comments` → todos los comentarios del reel (IG Graph `/{media-id}/comments`, paginado). Cache 60 s.

## Variables de entorno (Vercel → Settings → Environment Variables)

| Variable | Obligatoria | Qué es |
|---|---|---|
| `META_TOKEN` | Sí | Token del usuario del sistema (sin caducidad). Nunca en el código. |
| `META_CAMPAIGN_ID` | No | ID de la campaña. Si falta, busca la campaña con "ThruPlay" en el nombre en las cuentas del token. |
| `META_AD_ACCOUNT_ID` | No | Limita la búsqueda a esa cuenta publicitaria. |
| `IG_MEDIA_ID` | No | ID del reel. Si falta, sale del anuncio de la campaña o del shortcode. |
| `REEL_SHORTCODE` | No | Por defecto `DhC0fKYgzFA`. |
| `KEYWORD` | No | Palabra a contar en comentarios. Por defecto `NOVA`. |
| `PANEL_KEY` | No | Si se pone, el panel solo abre con `?k=<clave>` en la URL. |

Permisos del token: `ads_read`, `read_insights`, `instagram_basic`, `instagram_manage_comments`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement`.
Sin `instagram_manage_insights` el panel funciona, pero "Compartidos" y "Guardados" salen como "—".

Tras cambiar una variable hay que volver a desplegar (Deployments → Redeploy).

Enlace en producción: https://reels-paid-nova.vercel.app (proyecto Vercel reels-paid-nova).

## App de TV

`/tv.apk` es la app de Android TV del directo (instalable desde el navegador de la tele). No contiene claves ni datos: pide la contraseña del panel al abrirla.
