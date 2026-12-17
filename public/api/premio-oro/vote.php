<?php
declare(strict_types=1);

/**
 * Votación pública «Premio Trocha y Ruta de Oro 2026».
 *
 * POST /api/premio-oro/vote.php  {"candidate": "<id>", "credential": "<Google ID token>"}
 * Una cuenta de Google = un voto. No se guarda correo, nombre ni IP: solo un
 * HMAC del identificador estable de Google ('sub') con un pepper secreto.
 */

const MAX_BODY_BYTES = 8192;
const MAX_CREDENTIAL_LENGTH = 4096;
require __DIR__ . '/google-id-token.php';

// Nunca mostrar errores de PHP al cliente.
ini_set('display_errors', '0');

/** Responde JSON y termina. Siempre con las mismas cabeceras. */
function respond(int $status, bool $ok, ?string $error = null, array $headers = []): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    foreach ($headers as $header) {
        header($header);
    }
    $payload = $ok ? ['ok' => true] : ['ok' => false, 'error' => $error];
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

/** Registra solo la clase y el código de la excepción: sin mensaje (puede traer DSN, usuario o token). */
function log_failure(string $where, Throwable $e): void
{
    error_log(sprintf('[premio-oro] %s: %s (%s)', $where, get_class($e), (string) $e->getCode()));
}

set_exception_handler(static function (Throwable $e): void {
    log_failure('uncaught', $e);
    respond(500, false, 'server_error');
});

// 1. Método
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    respond(405, false, 'method_not_allowed', ['Allow: POST']);
}

// 2. Configuración (se necesita antes para conocer allowed_origins) y Origin
$configPath = getenv('PREMIO_ORO_CONFIG') ?: dirname(__DIR__, 3) . '/private/premio-oro-config.php';
$config = is_file($configPath) ? (static function (string $path) {
    return require $path;
})($configPath) : null;

$requiredStrings = ['db_dsn', 'pepper', 'google_client_id'];
$configValid = is_array($config)
    && isset($config['allowed_origins'])
    && is_array($config['allowed_origins'])
    && array_key_exists('db_user', $config)
    && array_key_exists('db_pass', $config);
if ($configValid) {
    foreach ($requiredStrings as $key) {
        if (!isset($config[$key]) || !is_string($config[$key]) || $config[$key] === '') {
            $configValid = false;
            break;
        }
    }
}

$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if (!$configValid) {
    // Sin config no se puede validar el origen: se distingue 503 de 403 solo si hay Origin.
    respond(503, false, 'unavailable');
}
if (!is_string($origin) || $origin === '' || !in_array($origin, $config['allowed_origins'], true)) {
    respond(403, false, 'forbidden_origin');
}

// 3. poll.json
$pollPath = __DIR__ . '/poll.json';
$pollRaw = is_file($pollPath) ? file_get_contents($pollPath) : false;
$poll = is_string($pollRaw) ? json_decode($pollRaw, true) : null;
if (
    !is_array($poll)
    || !isset($poll['pollId'], $poll['opensAt'], $poll['closesAt'], $poll['candidates'])
    || !is_string($poll['pollId']) || preg_match('/^[A-Za-z0-9_-]{1,32}$/', $poll['pollId']) !== 1
    || !is_string($poll['opensAt']) || !is_string($poll['closesAt'])
    || !is_array($poll['candidates'])
) {
    respond(503, false, 'unavailable');
}
try {
    $utc = new DateTimeZone('UTC');
    $opensAt = (new DateTimeImmutable($poll['opensAt']))->setTimezone($utc);
    $closesAt = (new DateTimeImmutable($poll['closesAt']))->setTimezone($utc);
} catch (Throwable) {
    respond(503, false, 'unavailable');
}

// 4. Cuerpo JSON (tope de tamaño, tipos estrictos)
$contentType = strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? ''));
if (!str_starts_with(trim($contentType), 'application/json')) {
    respond(400, false, 'bad_request');
}
$body = file_get_contents('php://input', false, null, 0, MAX_BODY_BYTES + 1);
if (!is_string($body) || $body === '' || strlen($body) > MAX_BODY_BYTES) {
    respond(400, false, 'bad_request');
}
$data = json_decode($body, true, 4);
if (
    !is_array($data)
    || !isset($data['candidate'], $data['credential'])
    || !is_string($data['candidate']) || $data['candidate'] === ''
    || !is_string($data['credential']) || $data['credential'] === ''
    || strlen($data['credential']) > MAX_CREDENTIAL_LENGTH
) {
    respond(400, false, 'bad_request');
}
$candidate = $data['candidate'];
$credential = $data['credential'];

// 5. Candidato válido
if (!in_array($candidate, $poll['candidates'], true)) {
    respond(400, false, 'invalid_candidate');
}

// 6. Ventana de votación (comparación en UTC)
$now = new DateTimeImmutable('now', $utc);
if ($now < $opensAt) {
    respond(403, false, 'not_open');
}
if ($now >= $closesAt) {
    respond(403, false, 'closed');
}

// 7. Verificar el ID token EN LOCAL (firma RS256 con los certificados públicos
// de Google, en caché según su Cache-Control). Google desaconseja `tokeninfo`
// en producción (se limita por IP y en Hostinger la IP de salida es compartida),
// y verificar en local hace que una petición basura cueste milisegundos.
try {
    $claims = verify_google_id_token($credential, google_certs_cache_path($config, $configPath));
} catch (RuntimeException) {
    respond(503, false, 'unavailable');
}
if ($claims === null) {
    respond(401, false, 'invalid_token');
}

$aud = $claims['aud'] ?? null;
$iss = $claims['iss'] ?? null;
$exp = $claims['exp'] ?? null;
$sub = $claims['sub'] ?? null;
$emailVerified = $claims['email_verified'] ?? null;

$valid = is_string($aud) && hash_equals($config['google_client_id'], $aud)
    && is_string($iss) && in_array($iss, ['accounts.google.com', 'https://accounts.google.com'], true)
    && (is_int($exp) || (is_string($exp) && ctype_digit($exp))) && (int) $exp > time()
    && ($emailVerified === true || $emailVerified === 'true')
    && is_string($sub) && $sub !== '' && strlen($sub) <= 255;
if (!$valid) {
    respond(401, false, 'invalid_token');
}

// 8. Seudonimizar (no es anónimo mientras exista el pepper): HMAC del sub. No se conserva nada más.
$voterHash = hash_hmac('sha256', $sub, $config['pepper']);
unset($claims, $sub, $credential, $data, $body);

// 9. Registrar el voto (la restricción UNIQUE impide el doble voto, incluso en carreras)
try {
    $pdo = new PDO(
        $config['db_dsn'],
        $config['db_user'],
        $config['db_pass'],
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => 5,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]
    );
    $stmt = $pdo->prepare('INSERT INTO premio_votes (poll_id, voter_hash, candidate) VALUES (?, ?, ?)');
    // La verificación con Google y la conexión pueden tardar segundos: se vuelve
    // a mirar la hora justo antes de insertar para que ningún voto entre después
    // del cierre (cuando results.php ya pudo publicar el conteo).
    if (new DateTimeImmutable('now', $utc) >= $closesAt) {
        respond(403, false, 'closed');
    }
    $stmt->execute([$poll['pollId'], $voterHash, $candidate]);
} catch (PDOException $e) {
    if ((string) $e->getCode() === '23000') {
        respond(409, false, 'already_voted');
    }
    log_failure('db', $e);
    respond(500, false, 'server_error');
}

respond(200, true);
