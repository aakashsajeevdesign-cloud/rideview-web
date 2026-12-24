<?php
/* Emails the website forms (contact, media proposal, media kit) to RideView. */
const MAIL_TO   = 'info@rideview.in';
const MAIL_FROM = 'info@rideview.in'; // must be an address on this website's own domain
const MAX_PER_IP = 8;                 // submissions allowed per visitor...
const WINDOW_SECONDS = 600;           // ...in this many seconds

// Only these fields are ever put in the email.
const FIELDS = ['Request', 'Name', 'Company', 'email', 'Phone', 'Enquiry type', 'Format', 'Industry', 'Campaign objective', 'Campaign requirements'];

ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function reply(int $status, bool $ok, string $message): void {
    http_response_code($status);
    echo json_encode(['success' => $ok, 'message' => $message]);
    exit;
}

/* One line of safe text: no control characters, so nothing can be added to the mail headers. */
function one_line(string $v): string {
    return trim((string) preg_replace('/[\x00-\x1F\x7F]+/', ' ', $v));
}

function header_text(string $v): string {
    return '=?UTF-8?B?' . base64_encode($v) . '?=';
}

function cut(string $v, int $max): string {
    return preg_match('/^.{0,' . $max . '}/us', $v, $m) ? $m[0] : '';
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    reply(405, false, 'Only form submissions are accepted.');
}

// Accept submissions from this website only.
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '') {
    $from = parse_url($origin, PHP_URL_HOST);
    $here = parse_url('http://' . ($_SERVER['HTTP_HOST'] ?? ''), PHP_URL_HOST);
    if (!$from || !$here || strcasecmp($from, $here) !== 0) reply(403, false, 'Not allowed.');
}

$raw = file_get_contents('php://input', false, null, 0, 30001);
if ($raw === false || strlen($raw) > 30000) reply(413, false, 'The message is too long.');
$in = json_decode($raw, true);
if (!is_array($in)) reply(400, false, 'The form could not be read.');

// Hidden field that people never see: only bots fill it in. Pretend it worked.
if (!empty($in['_honey'])) reply(200, true, 'Sent.');

$data = [];
foreach (FIELDS as $f) {
    if (!isset($in[$f]) || !is_string($in[$f])) continue;
    $long = strpos($f, 'Campaign') === 0;
    $v = $long ? trim((string) preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/', ' ', $in[$f])) : one_line($in[$f]);
    $v = cut($v, $long ? 5000 : 200);
    if ($v !== '') $data[$f] = $v;
}

$email = $data['email'] ?? '';
if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) reply(422, false, 'The email address is not valid.');
if ($email === '' && empty($data['Phone'])) reply(422, false, 'An email address or phone number is needed.');
$kit = isset($data['Request']);
if (!$kit && (empty($data['Name']) || empty($data['Company']))) reply(422, false, 'Name and company are needed.');

// Slow down repeated submissions from one address. The address is stored only as a hash.
$file = sys_get_temp_dir() . '/rvform_' . hash('sha256', __DIR__ . ($_SERVER['REMOTE_ADDR'] ?? ''));
$fh = @fopen($file, 'c+');
if ($fh && flock($fh, LOCK_EX)) {
    $now = time();
    $times = array_filter(array_map('intval', explode(',', (string) stream_get_contents($fh))), function ($t) use ($now) { return $t > $now - WINDOW_SECONDS; });
    if (count($times) >= MAX_PER_IP) reply(429, false, 'Too many submissions. Please try again later.');
    $times[] = $now;
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, implode(',', $times));
    fclose($fh);
}

if ($kit) $subject = 'Media kit request from ' . $email;
else $subject = ($data['Enquiry type'] ?? 'Media proposal request') . ' from ' . $data['Company'];

$lines = [];
foreach ($data as $f => $v) {
    $label = $f === 'email' ? 'Email' : $f;
    $lines[] = strpos($v, "\n") === false ? "$label: $v" : "$label:\n$v";
}
$body = implode("\n\n", $lines) . "\n\n--\nSent from the RideView website.";

$headers = [
    'From: ' . header_text('RideView website') . ' <' . MAIL_FROM . '>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
];
if ($email !== '') $headers[] = 'Reply-To: ' . $email;

$sent = @mail(MAIL_TO, header_text(cut($subject, 120)), chunk_split(base64_encode($body)), implode("\r\n", $headers), '-f' . MAIL_FROM);
if (!$sent) {
    error_log('RideView form: mail() refused the message.');
    reply(502, false, 'The email could not be sent.');
}
reply(200, true, 'Sent.');
