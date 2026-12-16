<?php
declare(strict_types=1);

/**
 * Verificación local de ID tokens de Google (RS256) para la votación del Premio
 * de Oro. Sin dependencias: certificados públicos de Google en caché de archivo.
 * Lo incluye vote.php; no responde nada por sí solo.
 */

const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v1/certs';
const CERTS_DEFAULT_TTL = 3600;
const CERTS_STALE_GRACE = 86400;

/** Ruta del caché de certificados: `certs_cache` de la config o, por defecto, junto a ella (fuera de public_html). */
function google_certs_cache_path(array $config, string $configPath): string
{
    $custom = $config['certs_cache'] ?? null;
    return is_string($custom) && $custom !== '' ? $custom : dirname($configPath) . '/premio-oro-google-certs.json';
}

function b64url_decode(string $value): ?string
{
    if ($value === '' || preg_match('/^[A-Za-z0-9_-]+$/', $value) !== 1) {
        return null;
    }
    $padded = strtr($value, '-_', '+/');
    $rest = strlen($padded) % 4;
    if ($rest !== 0) {
        $padded .= str_repeat('=', 4 - $rest);
    }
    $decoded = base64_decode($padded, true);
    return $decoded === false ? null : $decoded;
}

/**
 * Certificados PEM de Google indexados por `kid`. Usa el caché mientras no venza;
 * si Google no responde, acepta un caché vencido hasta CERTS_STALE_GRACE segundos.
 * Lanza RuntimeException si no hay certificados utilizables (→ 503).
 */
function google_certs(string $cachePath, bool $forceRefresh = false): array
{
    $cached = null;
    if (is_file($cachePath)) {
        $raw = file_get_contents($cachePath);
        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        if (is_array($decoded) && isset($decoded['expires'], $decoded['certs']) && is_array($decoded['certs'])) {
            $cached = $decoded;
        }
    }
    if (!$forceRefresh && $cached !== null && $cached['expires'] > time()) {
        return $cached['certs'];
    }

    $maxAge = CERTS_DEFAULT_TTL;
    $ch = curl_init(GOOGLE_CERTS_URL);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_TIMEOUT => 5,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_HEADERFUNCTION => static function ($curl, string $header) use (&$maxAge): int {
            if (preg_match('/^cache-control:.*max-age=(\d+)/i', $header, $m) === 1) {
                $maxAge = max(60, min((int) $m[1], 86400));
            }
            return strlen($header);
        },
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);

    $certs = ($raw !== false && $status === 200) ? json_decode((string) $raw, true) : null;
    if (is_array($certs) && $certs !== []) {
        $payload = json_encode(['expires' => time() + $maxAge, 'certs' => $certs]);
        $tmp = $cachePath . '.' . bin2hex(random_bytes(4)) . '.tmp';
        if (is_string($payload) && @file_put_contents($tmp, $payload, LOCK_EX) !== false) {
            @rename($tmp, $cachePath);
        }
        return $certs;
    }
    if ($cached !== null && $cached['expires'] + CERTS_STALE_GRACE > time()) {
        error_log('[premio-oro] certificados de Google no disponibles (HTTP ' . $status . '): se usa el caché');
        return $cached['certs'];
    }
    throw new RuntimeException('google_certs_unavailable');
}

/** Devuelve los claims si el JWT es un ID token de Google con firma válida; si no, null. */
function verify_google_id_token(string $jwt, string $cachePath): ?array
{
    $parts = explode('.', $jwt);
    if (count($parts) !== 3) {
        return null;
    }
    [$h64, $p64, $s64] = $parts;
    $headerRaw = b64url_decode($h64);
    $payloadRaw = b64url_decode($p64);
    $signature = b64url_decode($s64);
    if ($headerRaw === null || $payloadRaw === null || $signature === null) {
        return null;
    }
    $header = json_decode($headerRaw, true, 4);
    $claims = json_decode($payloadRaw, true, 8);
    if (!is_array($header) || !is_array($claims)) {
        return null;
    }
    // Solo RS256: nunca `none` ni HS256 (confusión de algoritmo).
    if (($header['alg'] ?? null) !== 'RS256' || !is_string($header['kid'] ?? null)) {
        return null;
    }
    $kid = $header['kid'];

    try {
        $certs = google_certs($cachePath);
        if (!isset($certs[$kid])) {
            // Google rotó sus claves: se refresca una vez.
            $certs = google_certs($cachePath, true);
        }
    } catch (RuntimeException $e) {
        // Sin certificados no se puede decidir: que lo trate quien llama (503).
        throw $e;
    }
    if (!isset($certs[$kid]) || !is_string($certs[$kid])) {
        return null;
    }
    $publicKey = openssl_pkey_get_public($certs[$kid]);
    if ($publicKey === false) {
        return null;
    }
    if (openssl_verify($h64 . '.' . $p64, $signature, $publicKey, OPENSSL_ALGO_SHA256) !== 1) {
        return null;
    }
    $iat = $claims['iat'] ?? null;
    if (is_int($iat) && $iat > time() + 300) {
        return null;
    }
    return $claims;
}

