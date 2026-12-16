<?php
declare(strict_types=1);
/**
 * Prueba de la verificación local de ID tokens (sin red): firma tokens con una
 * clave propia, la siembra como «certificado de Google» en el caché y revisa
 * los casos válidos e inválidos. Uso: php scripts/premio-oro/test-google-id-token.php
 */
require __DIR__ . '/../../public/api/premio-oro/google-id-token.php';

function b64url(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }

$key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
$csr = openssl_csr_new(['commonName' => 'test'], $key);
$cert = openssl_csr_sign($csr, null, $key, 1);
openssl_x509_export($cert, $pem);
$other = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);

$cache = sys_get_temp_dir() . '/premio-certs-' . bin2hex(random_bytes(4)) . '.json';
file_put_contents($cache, json_encode(['expires' => time() + 600, 'certs' => ['k1' => $pem]]));

function token(array $header, array $claims, $signKey): string {
    $h = b64url(json_encode($header)); $p = b64url(json_encode($claims));
    openssl_sign("$h.$p", $sig, $signKey, OPENSSL_ALGO_SHA256);
    return "$h.$p." . b64url($sig);
}
$claims = ['iss' => 'https://accounts.google.com', 'aud' => 'cid', 'sub' => '123', 'email_verified' => true, 'iat' => time(), 'exp' => time() + 3600];
$ok = token(['alg' => 'RS256', 'kid' => 'k1'], $claims, $key);

$cases = [
    'válido' => [$ok, true],
    'firma de otra clave' => [token(['alg' => 'RS256', 'kid' => 'k1'], $claims, $other), false],
    'payload alterado' => [(function () use ($ok) { [$h, , $s] = explode('.', $ok); return $h . '.' . b64url(json_encode(['sub' => '999'])) . '.' . $s; })(), false],
    'alg none' => [b64url(json_encode(['alg' => 'none', 'kid' => 'k1'])) . '.' . b64url(json_encode($claims)) . '.', false],
    'basura' => ['abc.def.ghi', false],
    'dos partes' => ['abc.def', false],
];
$fail = 0;
foreach ($cases as $name => [$jwt, $expectValid]) {
    $got = verify_google_id_token($jwt, $cache);
    $pass = ($got !== null) === $expectValid && (!$expectValid || $got['sub'] === '123');
    echo ($pass ? 'OK   ' : 'FAIL ') . $name . PHP_EOL;
    $fail += $pass ? 0 : 1;
}
// kid desconocido: intenta refrescar desde Google; sin red o sin ese kid → null o excepción, nunca válido.
try {
    $got = verify_google_id_token(token(['alg' => 'RS256', 'kid' => 'desconocido'], $claims, $key), $cache);
    $pass = $got === null;
} catch (RuntimeException) {
    $pass = true;
}
echo ($pass ? 'OK   ' : 'FAIL ') . 'kid desconocido' . PHP_EOL;
$fail += $pass ? 0 : 1;
@unlink($cache);
exit($fail === 0 ? 0 : 1);
