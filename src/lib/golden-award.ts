/**
 * Lógica pura de la votación del Premio Trocha y Ruta de Oro
 * (`/premio-de-oro-2026`). No importa `astro:content` ni `node:fs`: la usan
 * la página (build) y la island `GoldenAwardVote` (navegador).
 *
 * El servidor (`public/api/premio-oro/vote.php`) es quien decide de verdad si
 * la votación está abierta y si alguien ya votó; aquí solo se anticipa para
 * pintar el estado correcto sin ir a la red.
 */

export type PollStatus = 'upcoming' | 'open' | 'closed';

export function pollStatus(now: Date, opensAt: string, closesAt: string): PollStatus {
  const t = now.getTime();
  if (t < Date.parse(opensAt)) return 'upcoming';
  // >= igual que vote.php: a la hora exacta ya está cerrada.
  if (t >= Date.parse(closesAt)) return 'closed';
  return 'open';
}

/** Códigos de error que devuelve `vote.php` (contrato en `scripts/premio-oro/README.md`). */
export type VoteErrorCode =
  | 'already_voted'
  | 'not_open'
  | 'closed'
  | 'forbidden_origin'
  | 'bad_request'
  | 'invalid_candidate'
  | 'invalid_token'
  | 'method_not_allowed'
  | 'unavailable'
  | 'server_error'
  | 'network';

export type VoteOutcome = { kind: 'success' } | { kind: 'error'; code: VoteErrorCode };

const KNOWN: readonly VoteErrorCode[] = [
  'already_voted',
  'not_open',
  'closed',
  'forbidden_origin',
  'bad_request',
  'invalid_candidate',
  'invalid_token',
  'method_not_allowed',
  'unavailable',
  'server_error',
];

/** Traduce la respuesta HTTP del endpoint a un resultado; lo desconocido es `server_error`. */
export function parseVoteResponse(status: number, body: unknown): VoteOutcome {
  const data = (body && typeof body === 'object' ? body : {}) as { ok?: unknown; error?: unknown };
  if (status === 200 && data.ok === true) return { kind: 'success' };
  if (typeof data.error === 'string' && (KNOWN as readonly string[]).includes(data.error)) {
    return { kind: 'error', code: data.error as VoteErrorCode };
  }
  if (status === 409) return { kind: 'error', code: 'already_voted' };
  return { kind: 'error', code: 'server_error' };
}

/** Mensaje visible para cada error. `retry`: tiene sentido ofrecer «Intentar de nuevo». */
export function voteErrorMessage(code: VoteErrorCode): { title: string; body: string; retry: boolean } {
  switch (code) {
    case 'already_voted':
      return {
        title: 'Esta cuenta ya votó',
        body: 'Cada cuenta de Google cuenta una sola vez y tu voto ya quedó registrado. ¡Gracias por apoyar a nuestros deportistas!',
        retry: false,
      };
    case 'not_open':
      return { title: 'La votación aún no abre', body: 'Vuelve cuando abra para dejar tu voto.', retry: false };
    case 'closed':
      return { title: 'La votación cerró', body: 'Ya no se reciben votos. Los resultados están en esta página.', retry: false };
    case 'invalid_token':
      return { title: 'No pudimos verificar tu cuenta', body: 'Inicia sesión con Google de nuevo para confirmar tu voto.', retry: true };
    case 'network':
      return { title: 'Sin conexión', body: 'Revisa tu conexión a internet e inténtalo de nuevo. Tu voto no se registró.', retry: true };
    case 'invalid_candidate':
    case 'bad_request':
    case 'forbidden_origin':
    case 'method_not_allowed':
      return { title: 'No pudimos registrar el voto', body: 'Recarga la página e inténtalo de nuevo.', retry: true };
    case 'unavailable':
    case 'server_error':
    default:
      return { title: 'Algo falló de nuestro lado', body: 'Tu voto no se registró. Inténtalo de nuevo en unos minutos.', retry: true };
  }
}

/**
 * Navegadores internos de redes sociales (Instagram, Facebook, TikTok…), donde
 * Google suele bloquear el inicio de sesión («disallowed_useragent»). En ellos
 * se pide abrir la página en el navegador del teléfono.
 */
export function isInAppBrowser(userAgent: string): boolean {
  return /\b(Instagram|FBAN|FBAV|FB_IAB|FBIOS|Line\/|TikTok|musical_ly|Bytedance|Snapchat|Twitter)\b/i.test(
    userAgent,
  );
}

/** Android permite abrir Chrome con un intent; en iOS solo se puede indicar cómo. */
export function isAndroid(userAgent: string): boolean {
  return /Android/i.test(userAgent);
}

/** URL `intent://` que abre la página en Chrome desde el webview de Android. */
export function chromeIntentUrl(pageUrl: string): string {
  const u = new URL(pageUrl);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(pageUrl)};end`;
}

/** Clave de `localStorage` que recuerda (solo para la UI) que este navegador ya votó. */
export function votedStorageKey(pollId: string): string {
  return `trocha-premio-${pollId}-voted`;
}

/** Fecha legible en hora de Colombia: «31 de diciembre, 11:59 p. m.». */
export function formatColombiaDateTime(iso: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

// ─── Lo que usan la página y la island para pintar ─────────────────────────────

/**
 * Parte el título oficial («Premio Trocha y Ruta de Oro 2026») en las piezas
 * que la apertura compone por separado, como en las piezas gráficas del club:
 * antetítulo, nombre, la parte dorada y el año. Si el título no tiene esa forma
 * (el club lo cambia en el JSON), todo va en `name` y la página lo pinta entero.
 */
export interface AwardTitleParts {
  eyebrow: string | null;
  name: string;
  accent: string | null;
  year: string | null;
}

export function splitAwardTitle(title: string): AwardTitleParts {
  const m = /^(Premio)\s+(.+?)\s+(de\s+Oro)\s+(\d{4})$/i.exec(title.trim());
  if (!m) return { eyebrow: null, name: title.trim(), accent: null, year: null };
  return { eyebrow: m[1], name: m[2], accent: m[3], year: m[4] };
}

/** Fecha corta en hora de Colombia: «17 de diciembre». */
export function formatColombiaDate(iso: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'long',
  }).format(new Date(iso));
}

export type Medal = 'oro' | 'plata' | 'bronce' | 'puesto' | 'destacado';

/**
 * Nombre de cada ícono del palmarés. El ícono distingue por color y forma; este
 * texto va al lector de pantalla para que el metal no dependa solo del color
 * («Campeona en gymcana» no dice que fue oro).
 */
export const MEDAL_LABELS: Record<Medal, string> = {
  oro: 'Oro',
  plata: 'Plata',
  bronce: 'Bronce',
  puesto: 'Puesto',
  destacado: 'Destacado',
};

/** «1 competencia» / «5 competencias». */
export function competitionsLabel(count: number): string {
  return `${count} ${count === 1 ? 'competencia' : 'competencias'}`;
}

/**
 * Lee lo que este navegador guardó al votar. Se guarda el `shortName` (solo en
 * el propio navegador, para decir «Ya votaste por …»); un 409 guarda `'1'`
 * porque el servidor no dice por quién votó esa cuenta. Un nombre que no es de
 * ningún candidato (valor viejo o editado a mano) cuenta como voto sin nombre.
 */
export function readVotedFlag(
  raw: string | null,
  shortNames: readonly string[],
): { voted: boolean; name: string | null } {
  if (!raw) return { voted: false, name: null };
  return { voted: true, name: shortNames.includes(raw) ? raw : null };
}

/**
 * Qué pinta la island al montarse, en orden de prioridad: la ventana de fechas
 * manda (cerrada o por abrir no admite nada más), luego el voto ya registrado en
 * este navegador, la falta de configuración, el navegador interno de una red
 * social (donde Google bloquea el inicio de sesión) y, si nada de eso, abierta.
 */
export type InitialPhase = 'upcoming' | 'closed' | 'voted' | 'unavailable' | 'in-app' | 'open';

export function initialPhase(input: {
  status: PollStatus;
  voted: boolean;
  hasClientId: boolean;
  inApp: boolean;
}): InitialPhase {
  if (input.status !== 'open') return input.status;
  if (input.voted) return 'voted';
  if (!input.hasClientId) return 'unavailable';
  if (input.inApp) return 'in-app';
  return 'open';
}

// ─── Cierre y resultados ───────────────────────────────────────────────────────

/** Milisegundos que faltan para el cierre (0 si ya pasó o la fecha no es válida). */
export function msUntilClose(now: Date, closesAt: string): number {
  const ms = Date.parse(closesAt) - now.getTime();
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/** «0:59», «12:05»: lo que muestra la cuenta regresiva del último minuto(s). */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ':' + String(s).padStart(2, '0');
}

export type ResultsResponse =
  | { kind: 'ready'; total: number; tally: Record<string, number> }
  | { kind: 'not_closed' }
  | { kind: 'error' };

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/** Traduce la respuesta de `results.php`. Cualquier forma inesperada es `error`. */
export function parseResultsResponse(status: number, body: unknown): ResultsResponse {
  const data = (body && typeof body === 'object' ? body : {}) as {
    ok?: unknown;
    error?: unknown;
    total?: unknown;
    results?: unknown;
  };
  if (data.ok === false && data.error === 'not_closed') return { kind: 'not_closed' };
  if (status !== 200 || data.ok !== true || !Array.isArray(data.results)) return { kind: 'error' };
  const tally: Record<string, number> = {};
  for (const row of data.results) {
    const r = (row && typeof row === 'object' ? row : {}) as { candidate?: unknown; votes?: unknown };
    if (typeof r.candidate !== 'string' || !isCount(r.votes)) return { kind: 'error' };
    tally[r.candidate] = r.votes;
  }
  const total = Object.values(tally).reduce((a, b) => a + b, 0);
  return { kind: 'ready', total, tally };
}

export interface RankedRow<T extends { id: string }> {
  candidate: T;
  votes: number;
  /** Porcentaje con un decimal (0 si no hay votos). */
  percent: number;
  /** Puesto con empates compartidos: 1, 1, 3… */
  position: number;
  isWinner: boolean;
}

export interface RankedResults<T extends { id: string }> {
  rows: RankedRow<T>[];
  winners: RankedRow<T>[];
  total: number;
}

/**
 * Ordena por votos (descendente). Los empates comparten puesto y, para pintar,
 * conservan el orden de `premio.json` (sort estable). Sin votos no hay ganador.
 */
export function rankResults<T extends { id: string }>(
  tally: Record<string, number>,
  candidates: readonly T[],
): RankedResults<T> {
  const base = candidates.map((c) => ({ candidate: c, votes: tally[c.id] ?? 0 }));
  const total = base.reduce((a, r) => a + r.votes, 0);
  const sorted = [...base].sort((a, b) => b.votes - a.votes);
  const top = sorted[0]?.votes ?? 0;
  const rows = sorted.map((r) => ({
    ...r,
    percent: total > 0 ? Math.round((r.votes / total) * 1000) / 10 : 0,
    position: 1 + sorted.filter((o) => o.votes > r.votes).length,
    isWinner: total > 0 && r.votes === top,
  }));
  return { rows, winners: rows.filter((r) => r.isWinner), total };
}

/** «1.º», «2.º»… */
export function ordinal(n: number): string {
  return n + '.º';
}

/** «28,3 %» con coma decimal de Colombia. */
export function formatPercent(p: number): string {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(p) + ' %';
}

/** «1 voto» / «41 votos». */
export function votesLabel(n: number): string {
  return new Intl.NumberFormat('es-CO').format(n) + (n === 1 ? ' voto' : ' votos');
}
