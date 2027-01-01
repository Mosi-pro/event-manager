<?php
/*
 * Event Manager – E-Mail-Versand für die Kundenverwaltung
 * Diese Datei verschickt E-Mails nur im Auftrag deiner Kundenverwaltung.
 * Sie enthält einen geheimen Schlüssel: nicht weitergeben und nicht verändern.
 * Neuer Schlüssel: in der Kundenverwaltung erzeugen und die Datei neu hochladen.
 */
declare(strict_types=1);
const EM_TOKEN = '__EM_TOKEN__';
const EM_VERSION = __EM_VERSION__;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

function em_out(int $code, array $data): void {
  http_response_code($code);
  echo json_encode($data, JSON_UNESCAPED_UNICODE);
  exit;
}
/** Kürzt Text und entfernt Steuerzeichen (verhindert eingeschleuste Kopfzeilen). */
function em_cut(string $s, int $max): string {
  $s = preg_replace('/[\x00-\x1f\x7f]+/u', ' ', $s) ?? '';
  return function_exists('mb_substr') ? mb_substr($s, 0, $max, 'UTF-8') : substr($s, 0, $max);
}
function em_addr($v): string {
  return (is_string($v) && strlen($v) <= 254 && filter_var($v, FILTER_VALIDATE_EMAIL)) ? $v : '';
}
function em_word(string $s): string {
  return preg_match('/^[\x20-\x7e]*$/', $s) ? $s : '=?UTF-8?B?' . base64_encode($s) . '?=';
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') em_out(405, ['ok' => false, 'error' => 'Nur für die Kundenverwaltung.']);
if (EM_TOKEN === '__EM' . '_TOKEN__') em_out(500, ['ok' => false, 'error' => 'Die Datei enthält keinen Schlüssel – bitte aus der Kundenverwaltung herunterladen.']);
$token = $_SERVER['HTTP_X_EM_TOKEN'] ?? '';
if (!is_string($token) || !hash_equals(EM_TOKEN, $token)) {
  usleep(700000);
  em_out(403, ['ok' => false, 'error' => 'Schlüssel passt nicht – PHP-Datei neu herunterladen und hochladen.']);
}

$m = json_decode((string) file_get_contents('php://input', false, null, 0, 6 * 1024 * 1024), true);
if (!is_array($m)) em_out(400, ['ok' => false, 'error' => 'Ungültige Anfrage.']);
if (!empty($m['ping'])) em_out(200, ['ok' => true, 'version' => EM_VERSION, 'mail' => function_exists('mail'), 'php' => PHP_VERSION]);

$to = em_addr($m['to'] ?? '');
$from = em_addr($m['fromEmail'] ?? '');
$bcc = em_addr($m['bcc'] ?? '');
$reply = em_addr($m['replyTo'] ?? '');
if ($to === '' || $from === '') em_out(400, ['ok' => false, 'error' => 'Empfänger- oder Absenderadresse ungültig.']);
$fromName = em_cut((string) ($m['fromName'] ?? ''), 80);
$subject = em_cut((string) ($m['subject'] ?? ''), 200);
$text = (string) ($m['text'] ?? '');
$html = (string) ($m['html'] ?? '');

$alt = 'alt-' . bin2hex(random_bytes(12));
$body = "--$alt\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($text))
      . "--$alt\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($html))
      . "--$alt--\r\n";
$type = "multipart/alternative; boundary=\"$alt\"";

$files = is_array($m['attachments'] ?? null) ? array_slice($m['attachments'], 0, 5) : [];
if ($files) {
  $mix = 'mix-' . bin2hex(random_bytes(12));
  $out = "--$mix\r\nContent-Type: $type\r\n\r\n" . $body;
  foreach ($files as $f) {
    if (!is_array($f)) continue;
    $name = preg_replace('/[^A-Za-z0-9._-]/', '_', (string) ($f['filename'] ?? 'datei')) ?: 'datei';
    $ctype = preg_match('#^[a-z]+/[a-z0-9.+-]+$#i', (string) ($f['type'] ?? '')) ? (string) $f['type'] : 'application/octet-stream';
    $data = base64_decode((string) ($f['content'] ?? ''), true);
    if ($data === false) continue;
    $out .= "--$mix\r\nContent-Type: $ctype; name=\"$name\"\r\nContent-Disposition: attachment; filename=\"$name\"\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($data));
  }
  $body = $out . "--$mix--\r\n";
  $type = "multipart/mixed; boundary=\"$mix\"";
}

$headers = [
  'From: ' . ($fromName !== '' ? em_word($fromName) . ' ' : '') . "<$from>",
  'MIME-Version: 1.0',
  "Content-Type: $type",
];
if ($reply !== '') $headers[] = "Reply-To: <$reply>";
if ($bcc !== '') $headers[] = "Bcc: <$bcc>";

if (!function_exists('mail')) em_out(500, ['ok' => false, 'error' => 'PHP mail() ist auf dem Webspace nicht verfügbar.']);
$ok = @mail($to, em_word($subject), $body, implode("\r\n", $headers), '-f' . $from);
if (!$ok) em_out(500, ['ok' => false, 'error' => 'Der Webspace hat die E-Mail nicht angenommen. Ist die Absenderadresse ein Postfach dieser Domain?']);
em_out(200, ['ok' => true]);
