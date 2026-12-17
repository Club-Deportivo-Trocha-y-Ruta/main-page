<?php
declare(strict_types=1);

/**
 * Resultados de la votación «Premio Trocha y Ruta de Oro 2026».
 *
 * GET /api/premio-oro/results.php
 * Antes de closesAt (hora del servidor, UTC) responde 403 not_closed SIN tocar
 * la base: los conteos parciales nunca salen. Después devuelve solo agregados:
 *   {"ok":true,"total":N,"results":[{"candidate":"id","votes":n},…]}
 * con todos los candidatos de poll.json (incluidos los de cero votos).
 */

ini_set('display_errors', '0');

/** Responde JSON y termina. */
function respond(int $status, array $payload, array $headers = []): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    foreach ($headers as $header) {
        header($header);
    }
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

/** Igual que vote.php: solo clase y código, nunca el mensaje (puede traer el DSN). */
function log_failure(string $where, Throwable $e): void
{
    error_log(sprintf('[premio-oro] results %s: %s (%s)', $where, get_class($e), (string) $e->getCode()));
}

const NO_STORE = ['Cache-Control: no-store'];

set_exception_handler(static function (Throwable $e): void {
    log_failure('uncaught', $e);
    respond(500, ['ok' => false, 'error' => 'server_error'], NO_STORE);
});

// 1. Método
$method = $_SERVER['REQUEST_METHOD'] ?? '';
if ($method !== 'GET' && $method !== 'HEAD') {
    respond(405, ['ok' => false, 'error' => 'method_not_allowed'], array_merge(NO_STORE, ['Allow: GET']));
}

// 2. poll.json (fechas y lista cerrada de candidatos, generado en el build)
$pollPath = __DIR__ . '/poll.json';
$pollRaw = is_file($pollPath) ? file_get_contents($pollPath) : false;
$poll = is_string($pollRaw) ? json_decode($pollRaw, true) : null;
if (
    !is_array($poll)
    || !isset($poll['pollId'], $poll['closesAt'], $poll['candidates'])
    || !is_string($poll['pollId']) || preg_match('/^[A-Za-z0-9_-]{1,32}$/', $poll['pollId']) !== 1
    || !is_string($poll['closesAt'])
    || !is_array($poll['candidates'])
) {
    respond(503, ['ok' => false, 'error' => 'unavailable'], NO_STORE);
}
try {
    $utc = new DateTimeZone('UTC');
    $closesAt = (new DateTimeImmutable($poll['closesAt']))->setTimezone($utc);
} catch (Throwable) {
    respond(503, ['ok' => false, 'error' => 'unavailable'], NO_STORE);
}

// 3. Antes del cierre no se consulta la base. no-store: que ninguna caché
// guarde este 403 y lo siga sirviendo después de la hora.
$now = new DateTimeImmutable('now', $utc);
if ($now < $closesAt) {
    respond(403, ['ok' => false, 'error' => 'not_closed'], NO_STORE);
}

// 4. Config (misma que vote.php)
$configPath = getenv('PREMIO_ORO_CONFIG') ?: dirname(__DIR__, 3) . '/private/premio-oro-config.php';
$config = is_file($configPath) ? (static function (string $path) {
    return require $path;
})($configPath) : null;
if (
    !is_array($config)
    || !isset($config['db_dsn']) || !is_string($config['db_dsn']) || $config['db_dsn'] === ''
    || !array_key_exists('db_user', $config) || !array_key_exists('db_pass', $config)
) {
    respond(503, ['ok' => false, 'error' => 'unavailable'], NO_STORE);
}

// 5. Conteo agregado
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
    $stmt = $pdo->prepare('SELECT candidate, COUNT(*) AS votes FROM premio_votes WHERE poll_id = ? GROUP BY candidate');
    $stmt->execute([$poll['pollId']]);
    $rows = $stmt->fetchAll();
} catch (PDOException $e) {
    log_failure('db', $e);
    respond(500, ['ok' => false, 'error' => 'server_error'], NO_STORE);
}

$counts = [];
foreach ($poll['candidates'] as $id) {
    if (is_string($id)) {
        $counts[$id] = 0;
    }
}
foreach ($rows as $row) {
    $id = $row['candidate'] ?? null;
    if (is_string($id) && array_key_exists($id, $counts)) {
        $counts[$id] = (int) $row['votes'];
    }
}

$results = [];
$total = 0;
foreach ($counts as $id => $votes) {
    $results[] = ['candidate' => $id, 'votes' => $votes];
    $total += $votes;
}

// Tras el cierre el conteo ya no cambia: una caché corta alivia la base si
// muchos abren la página a la vez.
respond(200, ['ok' => true, 'total' => $total, 'results' => $results], ['Cache-Control: public, max-age=60']);
