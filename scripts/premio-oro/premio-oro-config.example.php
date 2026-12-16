<?php
/**
 * Plantilla de configuración de la votación «Premio Trocha y Ruta de Oro».
 *
 * DÓNDE SUBIRLA: copiar como premio-oro-config.php a la carpeta /private/,
 * hermana de public_html (o sea /private/premio-oro-config.php al mismo nivel
 * que /public_html). NUNCA dentro de public_html ni al repositorio.
 *
 * Para pruebas locales se puede apuntar a otra ruta con la variable de entorno
 * PREMIO_ORO_CONFIG.
 */

return [
    // Datos de la base creada en hPanel. En Hostinger el host suele ser localhost.
    'db_dsn'  => 'mysql:host=localhost;dbname=u000000000_premio;charset=utf8mb4',
    'db_user' => 'u000000000_premio',
    'db_pass' => 'CAMBIAR-contrasena-de-la-base',

    // Secreto para anonimizar el sub de Google. Generarlo con: openssl rand -hex 32
    // Si se pierde o cambia, los votos ya guardados no se pueden reasociar y
    // quien votó podría votar otra vez: no cambiarlo durante la votación.
    'pepper'  => 'CAMBIAR-por-el-resultado-de-openssl-rand-hex-32',

    // ID de cliente OAuth (tipo «Aplicación web») de Google Cloud Console.
    'google_client_id' => '0000000000-xxxxxxxxxxxxxxxx.apps.googleusercontent.com',

    // Orígenes desde los que se acepta el voto (esquema + dominio, sin barra final).
    'allowed_origins' => [
        'https://clubdeportivotrochayruta.org',
    ],
];
