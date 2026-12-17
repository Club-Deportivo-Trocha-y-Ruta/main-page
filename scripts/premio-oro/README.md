# Votación «Premio Trocha y Ruta de Oro 2026»

Backend mínimo en PHP + MySQL. Un voto por cuenta de Google; los resultados no se exponen en la web.

- Endpoint: `public/api/premio-oro/vote.php` (se sube con el resto del sitio).
- `poll.json` (candidatos y fechas) lo genera el build de Astro en esa misma carpeta.
- Secretos: fuera de `public_html`, en `/private/premio-oro-config.php`.

## Requisitos y decisiones

- **PHP ≥ 8.1** con cURL y OpenSSL (confirmarlo en hPanel → Avanzado → Configuración de PHP).
- **Client ID exclusivo** para la votación: cualquier ID token emitido para ese Client ID sirve para un voto mientras no expire, así que no se comparte con otros sistemas.
- El ID token se verifica **en local** (firma RS256 con los certificados públicos de Google, `google-id-token.php`), no con `tokeninfo`, que Google desaconseja en producción y limita por IP. Los certificados se guardan en `/private/premio-oro-google-certs.json` (o en `certs_cache` de la config) según su `Cache-Control`; si Google no responde se usa el caché vencido hasta 24 h. La carpeta `/private/` debe ser escribible por PHP.
- Prueba sin red de la verificación: `php scripts/premio-oro/test-google-id-token.php` (o `docker run --rm -v "$PWD:/x:ro" -w /x php:8.3-cli php scripts/premio-oro/test-google-id-token.php`).

## Instalación en Hostinger

1. Base MySQL: en 2026 la tabla vive en la **misma base que la plataforma `me`** (`u697361064_trocha_y_ruta`, credenciales de su `.env.production`; su Alembic ignora `premio_votes` con `EXTERNAL_TABLES` en `backend/alembic/env.py`). Para aislarla, crear en hPanel → **Bases de datos** una base y un usuario propios (llevan prefijo `u000000000_`).
2. Abrir **phpMyAdmin** de esa base, pestaña **SQL**, pegar el `CREATE TABLE` de `schema.sql` y ejecutar.
3. Copiar `premio-oro-config.example.php` como `premio-oro-config.php`, rellenar los valores y generar el pepper con `openssl rand -hex 32`.
4. Subirlo por el Administrador de archivos o FTPS a `/private/premio-oro-config.php`, al lado de `public_html` (no dentro).
5. Desplegar el sitio. Verificar que `https://clubdeportivotrochayruta.org/api/premio-oro/poll.json` responde y que `/private/` no es accesible desde la web.

El ID de cliente de Google (OAuth, aplicación web) debe tener autorizado el origen `https://clubdeportivotrochayruta.org`.

Si el entorno `develop` se sirve desde otro dominio, agregarlo también a `allowed_origins` de su config y a los orígenes autorizados del Client ID.

## Probar en local

`npm run dev` reenvía `/api/premio-oro/vote.php` a `http://localhost:8080` (o a `PREMIO_ORO_DEV_API`). Con PHP instalado (`brew install php`):

1. Copiar la config de ejemplo fuera del repo con `db_dsn` = `sqlite:/ruta/votes.sqlite`, `db_user`/`db_pass` = `null` y `allowed_origins` = `['http://localhost:4321']`; crear la tabla en ese SQLite.
2. `npm run build:only` para que exista `dist/api/premio-oro/poll.json`.
3. `PREMIO_ORO_CONFIG=/ruta/config.php php -S localhost:8080 -t dist` y, en otra terminal, `npm run dev`.

El Client ID debe tener `http://localhost:4321` como origen autorizado para que aparezca el botón de Google.

## Consultar resultados

En phpMyAdmin, pestaña SQL:

```sql
SELECT candidate, COUNT(*) AS votes FROM premio_votes WHERE poll_id = 'oro-2026' GROUP BY candidate ORDER BY votes DESC;
SELECT COUNT(*) AS total FROM premio_votes WHERE poll_id = 'oro-2026';
```

Tras la premiación, borrar los hashes (consultas al final de `schema.sql`).

## Probar con curl

Reemplazar `$H` por el dominio. Las pruebas de ventana de fechas dependen de `poll.json`.

```bash
H=https://clubdeportivotrochayruta.org
U=$H/api/premio-oro/vote.php
J='Content-Type: application/json'

# 405 method_not_allowed
curl -si $U | head -1
# 403 forbidden_origin (sin Origin, o con otro origen)
curl -s -X POST -H "$J" -d '{"candidate":"x","credential":"x"}' $U
curl -s -X POST -H "$J" -H 'Origin: https://otro.example' -d '{"candidate":"x","credential":"x"}' $U
# 400 bad_request (cuerpo que no es JSON válido o sin campos)
curl -s -X POST -H "$J" -H "Origin: $H" -d 'no-json' $U
# 400 invalid_candidate (usar un id que no esté en poll.json)
curl -s -X POST -H "$J" -H "Origin: $H" -d '{"candidate":"no-existe","credential":"x"}' $U
# 401 invalid_token (candidato válido de poll.json, credencial falsa)
curl -s -X POST -H "$J" -H "Origin: $H" -d '{"candidate":"<id-de-poll.json>","credential":"falso"}' $U
```

- `403 not_open` / `403 closed`: depende de `opensAt` / `closesAt` de `poll.json` (el candidato debe ser válido).
- `409 already_voted` y `200`: requieren un ID token real; votar dos veces desde la página con la misma cuenta.
- `503 unavailable`: renombrar temporalmente la config o `poll.json`. También se devuelve si Google no responde.
- `500 server_error`: error de base de datos; revisar el `error_log` del hosting (solo registra clase y código, sin datos personales).

## Resultados (`results.php`)

`GET /api/premio-oro/results.php`. La hora la decide el servidor con `closesAt` de `poll.json`:

- Antes del cierre: `403 {"ok":false,"error":"not_closed"}` con `Cache-Control: no-store`, **sin consultar la base** (los conteos parciales nunca salen).
- Después: `200 {"ok":true,"total":N,"results":[{"candidate":"id","votes":n},…]}` con todos los candidatos de `poll.json` (los de cero votos incluidos) y `Cache-Control: public, max-age=60`. Solo agregados: nada de hashes ni fechas.
- Errores: `405` (otro método), `503 unavailable` (sin `poll.json` o sin config), `500 server_error` (base; el detalle va al `error_log`).

La island `GoldenAwardVote` cierra sola a la hora exacta (intervalo que sobrevive a pestañas en segundo plano), monta `GoldenAwardResults` y lo consulta; si recibe `not_closed` porque el reloj del visitante va adelantado, reintenta cada 3 s.

Prueba rápida en producción: `curl -i https://clubdeportivotrochayruta.org/api/premio-oro/results.php`. El total debe coincidir con `SELECT COUNT(*) FROM premio_votes WHERE poll_id='oro-2026';`.
