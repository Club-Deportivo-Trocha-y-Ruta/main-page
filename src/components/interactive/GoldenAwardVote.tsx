import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { PUBLIC_GOOGLE_CLIENT_ID } from 'astro:env/client';
import SuccessConfetti from './SuccessConfetti';
import GoldenAwardResults from './GoldenAwardResults';
import {
  chromeIntentUrl,
  competitionsLabel,
  formatColombiaDateTime,
  formatCountdown,
  initialPhase,
  msUntilClose,
  isAndroid,
  isInAppBrowser,
  MEDAL_LABELS,
  parseVoteResponse,
  pollStatus,
  readVotedFlag,
  voteErrorMessage,
  votedStorageKey,
  type InitialPhase,
  type Medal,
  type VoteErrorCode,
  type VoteOutcome,
} from '@lib/golden-award';
import { shareUrl } from '@lib/utm';

// ─── Votación del Premio Trocha y Ruta de Oro (/premio-de-oro-2026) ──────────
//
// Island con client:visible. La página la renderiza en el servidor con las
// cuatro candidaturas: sin JS se ven igual (radios deshabilitados) y un
// <noscript> de la página explica que votar necesita JavaScript.
//
// Flujo: el estado inicial se decide al montar (fechas con la hora del cliente,
// voto guardado en este navegador, client id, navegador interno de una red
// social; ver initialPhase en @lib/golden-award). Al elegir una tarjeta aparece
// la hoja inferior con el botón oficial de Google; Google Identity Services se
// descarga SOLO en ese momento y una sola vez. El credential que devuelve Google
// viaja en el POST y no se guarda en ningún otro lado. El servidor es quien
// decide: lo que conteste (ya votó, cerrada…) reemplaza lo que la island había
// anticipado.
//
// Privacidad: los candidatos son menores y el voto es secreto. A la analítica
// solo van la etapa o el código de error (content_id), nunca el candidato. El
// shortName elegido se guarda únicamente en el localStorage de quien votó, para
// decirle «Ya votaste por …» si vuelve.
//
// La hoja inferior es sticky dentro de la island, no fixed: así queda en el
// orden del DOM justo después de las tarjetas (Tab llega a ella desde el grupo
// de radios) y no la tapan la sección ni el pie que vienen después, que pintan
// encima de cualquier fixed atrapado en el contexto de apilamiento (isolate) de
// la sección. Requiere que la sección recorte con overflow-clip y no con
// overflow-hidden (la página usa SectionShell con scrollDriven).

const VOTE_ENDPOINT = '/api/premio-oro/vote.php';
/** Desde cuándo se muestra la cuenta regresiva en la placa: los últimos 15 minutos. */
const COUNTDOWN_MS = 15 * 60_000;
const GSI_SRC = 'https://accounts.google.com/gsi/client';
const POLICY_HREF = '/politica-de-tratamiento-de-datos';

export interface VoteImage {
  src: string;
  srcSet: string;
  sizes: string;
  width: number;
  height: number;
}

export interface VoteCandidate {
  id: string;
  firstName: string;
  lastName: string;
  shortName: string;
  category: string;
  record: { competition: string; results: { medal: Medal; text: string }[] }[];
  image: VoteImage;
}

export interface GoldenAwardVoteProps {
  pollId: string;
  opensAt: string;
  closesAt: string;
  candidates: VoteCandidate[];
  /** URL canónica de la página: base del enlace de WhatsApp. */
  pageUrl: string;
  /** Título del premio, para el mensaje de invitación por WhatsApp. */
  title: string;
}

type Phase = 'init' | InitialPhase | 'submitting' | 'success' | 'error';
type GisState = 'idle' | 'loading' | 'ready' | 'failed';

// ─── Google Identity Services ───────────────────────────────────────────────

interface GsiId {
  initialize(config: Record<string, unknown>): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
}

type VoteWindow = Window & {
  google?: { accounts?: { id?: GsiId } };
  __trochaEmit?: (name: string, params: Record<string, string>) => void;
};

function gsi(): GsiId | undefined {
  return (window as VoteWindow).google?.accounts?.id;
}

let gsiLoading: Promise<GsiId> | null = null;

/** Descarga el cliente de Google una sola vez por página; si falla, permite reintentar. */
function loadGis(): Promise<GsiId> {
  const ready = gsi();
  if (ready) return Promise.resolve(ready);
  if (gsiLoading) return gsiLoading;
  gsiLoading = new Promise<GsiId>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GSI_SRC;
    script.async = true;
    script.onload = () => {
      const id = gsi();
      if (id) resolve(id);
      else reject(new Error('gsi'));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('gsi'));
    };
    document.head.appendChild(script);
  }).catch((err: unknown) => {
    gsiLoading = null;
    throw err;
  });
  return gsiLoading;
}

function emit(name: 'vote_start' | 'vote_complete' | 'vote_error', contentId: string) {
  try {
    (window as VoteWindow).__trochaEmit?.(name, { content_id: contentId });
  } catch {
    // La analítica nunca rompe la votación.
  }
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Navegación privada o webview sin almacenamiento: solo se pierde el recordatorio.
  }
}

function removeStorage(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Sin almacenamiento no hay marca que borrar.
  }
}

function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ─── Piezas visuales ────────────────────────────────────────────────────────

/** Metal de cada medalla: disco del color y un aro interior más claro, con cinta roja. */
const MEDAL_FILL: Record<'oro' | 'plata' | 'bronce', [string, string]> = {
  oro: ['#e9b82f', '#fbe08a'],
  plata: ['#b9bfc8', '#eef0f3'],
  bronce: ['#b8743c', '#f0b27a'],
};

/** Ícono del palmarés: medalla con cinta (metales), aro (puesto) o estrella (destacado). */
function MedalIcon({ medal }: { medal: Medal }) {
  if (medal === 'destacado') {
    return (
      <svg viewBox="0 0 20 20" className="mt-0.5 size-4 shrink-0" aria-hidden="true">
        <path
          d="M10 1.8l2.4 5.1 5.6.6-4.2 3.8 1.2 5.5L10 14l-5 2.8 1.2-5.5L2 7.5l5.6-.6L10 1.8z"
          fill="var(--oro-300, #f5d27a)"
        />
      </svg>
    );
  }
  if (medal === 'puesto') {
    return (
      <svg viewBox="0 0 20 20" className="mt-0.5 size-4 shrink-0" aria-hidden="true">
        <circle
          cx="10"
          cy="11"
          r="6.2"
          fill="none"
          stroke="rgb(255 255 255 / 0.7)"
          strokeWidth="1.8"
        />
        <path d="M7 1.5h6l-1.6 3.6H8.6z" fill="rgb(255 255 255 / 0.55)" />
      </svg>
    );
  }
  const [base, shine] = MEDAL_FILL[medal];
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 size-4 shrink-0" aria-hidden="true">
      <path d="M5.5 1h3.2L10 4.4 11.3 1h3.2l-2.6 5.4H8.1z" fill="#c0262d" />
      <circle cx="10" cy="12.2" r="6.3" fill={base} />
      <circle cx="10" cy="12.2" r="4" fill="none" stroke={shine} strokeWidth="1.4" />
    </svg>
  );
}

function WhatsappIcon() {
  return (
    <svg className="size-5 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.04 2.003c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01a9.82 9.82 0 0 0-7.01-2.9Zm5.43 12.377c-.25-.13-1.47-.72-1.69-.81-.23-.08-.37-.12-.56.12-.16.25-.64.81-.78.97-.15.17-.29.19-.53.07-.26-.13-1.06-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.12-.24-.01-.39.11-.5.11-.11.27-.29.37-.44.13-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.11-.56-1.35-.77-1.84-.2-.48-.4-.42-.56-.43-.14 0-.3-.01-.47-.01s-.43.06-.66.31c-.22.25-.87.86-.87 2.07 0 1.22.89 2.39 1 2.56.14.17 1.76 2.67 4.25 3.73.59.27 1.05.42 1.41.53.59.19 1.13.16 1.56.1.48-.07 1.46-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.07-.1-.23-.16-.48-.27Z" />
    </svg>
  );
}

function Spinner() {
  return (
    <svg
      className="size-4 shrink-0 motion-safe:animate-spin"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

type PlateIconKind = 'clock' | 'lock' | 'check' | 'info';

const PLATE_ICON_PATHS: Record<PlateIconKind, string> = {
  clock: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  info: 'M12 8h.01M11 12h1v5h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
};

function PlateIcon({ kind }: { kind: PlateIconKind }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5 text-(--oro-300)"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PLATE_ICON_PATHS[kind]} />
    </svg>
  );
}

const WHATSAPP_CLASS =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#25D366] px-6 py-3 font-bold text-surface-dark transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#25D366] motion-reduce:transition-none motion-reduce:hover:scale-100';

const GOLD_BUTTON_CLASS =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-(--oro-400) px-5 py-2.5 text-sm font-bold text-(--oro-ink) transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--oro-300) motion-reduce:transition-none motion-reduce:hover:scale-100';

const GHOST_BUTTON_CLASS =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/35 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:border-(--oro-300) hover:text-(--oro-200) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--oro-300)';

// ─── Componente ─────────────────────────────────────────────────────────────

export default function GoldenAwardVote({
  pollId,
  opensAt,
  closesAt,
  candidates,
  pageUrl,
  title,
}: GoldenAwardVoteProps) {
  const uid = useId();
  const headingId = uid + '-titulo';
  const storageKey = votedStorageKey(pollId);

  const [phase, setPhase] = useState<Phase>('init');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [votedName, setVotedName] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<VoteErrorCode | null>(null);
  const [gis, setGis] = useState<GisState>('idle');
  const [buttonHost, setButtonHost] = useState<HTMLDivElement | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [android, setAndroid] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(pageUrl);
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [focusRequest, setFocusRequest] = useState(0);
  /** Milisegundos al cierre, solo en los últimos COUNTDOWN_MS (null antes). */
  const [remaining, setRemaining] = useState<number | null>(null);

  const selectedRef = useRef<string | null>(null);
  const startedRef = useRef(false);
  const initializedRef = useRef(false);
  const mountedRef = useRef(true);
  const plateHeadingRef = useRef<HTMLHeadingElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);
  const errorHeadingRef = useRef<HTMLHeadingElement>(null);
  const submitRef = useRef<(credential: string | undefined) => void>(() => {});
  const phaseRef = useRef<Phase>('init');
  phaseRef.current = phase;
  const handledFocusRef = useRef(0);
  const focusHostAfterRetryRef = useRef(false);
  const submittingRef = useRef<HTMLParagraphElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const selected = candidates.find((c) => c.id === selectedId) ?? null;
  const canSelect = phase === 'open' || phase === 'error';
  const closesLabel = formatColombiaDateTime(closesAt);

  const voteWithAnotherAccount = () => {
    removeStorage(storageKey);
    setVotedName(null);
    setSelectedId(null);
    setPhase(
      initialPhase({
        status: pollStatus(new Date(), opensAt, closesAt),
        voted: false,
        hasClientId: Boolean(PUBLIC_GOOGLE_CLIENT_ID),
        inApp: isInAppBrowser(window.navigator.userAgent),
      }),
    );
  };
  const inviteText = 'Ya voté en el ' + title + '. ¡Vota tú también!';
  const whatsappHref =
    'https://wa.me/?text=' + encodeURIComponent(inviteText + ' ' + shareUrl(pageUrl, 'whatsapp'));

  // Estado inicial: solo en el navegador (el SSR pinta 'init').
  useEffect(() => {
    mountedRef.current = true;
    const ua = window.navigator.userAgent;
    const flag = readVotedFlag(
      readStorage(storageKey),
      candidates.map((c) => c.shortName),
    );
    setVotedName(flag.name);
    setAndroid(isAndroid(ua));
    setCurrentUrl(window.location.href);
    setPhase(
      initialPhase({
        status: pollStatus(new Date(), opensAt, closesAt),
        voted: flag.voted,
        hasClientId: Boolean(PUBLIC_GOOGLE_CLIENT_ID),
        inApp: isInAppBrowser(ua),
      }),
    );
    return () => {
      mountedRef.current = false;
    };
    // Solo al montar: las props vienen del build y no cambian.
  }, []);

  // Cierre en vivo: a la hora exacta la página deja de ofrecer el voto y pasa
  // a los resultados sin recargar. Un intervalo (y no un solo setTimeout)
  // porque los navegadores congelan los temporizadores en pestañas de fondo;
  // al volver, el siguiente tic lo corrige. Un voto en vuelo manda: se espera
  // la respuesta del servidor. Tras un éxito se deja ver la confirmación un
  // momento antes de pasar a los resultados.
  useEffect(() => {
    if (phase === 'init' || phase === 'upcoming' || phase === 'closed') return;
    let successTimer = 0;
    const tick = () => {
      const ms = msUntilClose(new Date(), closesAt);
      setRemaining(ms > 0 && ms <= COUNTDOWN_MS ? ms : null);
      if (ms > 0) return;
      const current = phaseRef.current;
      if (current === 'submitting') return;
      window.clearInterval(interval);
      if (current === 'success') {
        successTimer = window.setTimeout(() => closeNow(), 3500);
      } else {
        closeNow();
      }
    };
    const interval = window.setInterval(tick, 500);
    tick();
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', tick);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(successTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', tick);
    };
  }, [phase, closesAt]);

  function closeNow() {
    if (!mountedRef.current) return;
    selectedRef.current = null;
    setSelectedId(null);
    setErrorCode(null);
    setRemaining(null);
    setPhase('closed');
    setAnnouncement('La votación cerró. Estamos contando los votos.');
  }

  // Foco al titular del estado nuevo (éxito, error o respuesta del servidor).
  // El desplazamiento lo hace el bloque que lo contiene, con scroll-margin para
  // que la cabecera fija no lo tape; el error vive en la hoja inferior, que ya
  // está a la vista.
  // Reacciona SOLO a un incremento de focusRequest: cambios de fase posteriores
  // (otra elección con flechas, reintentar, enviar) no deben robar el foco.
  useEffect(() => {
    if (focusRequest === 0 || focusRequest === handledFocusRef.current) return;
    handledFocusRef.current = focusRequest;
    const phase = phaseRef.current;
    const target =
      phase === 'success'
        ? successHeadingRef.current
        : phase === 'error'
          ? errorHeadingRef.current
          : plateHeadingRef.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    if (phase !== 'error') {
      target.closest<HTMLElement>('[data-premio-anchor]')?.scrollIntoView?.({ block: 'start' });
    }
  }, [focusRequest]);

  // «Intentar de nuevo» desmonta el botón enfocado: el foco pasa al contenedor
  // del botón de Google cuando la hoja lo vuelve a montar.
  useEffect(() => {
    if (phase !== 'open' || !buttonHost || !focusHostAfterRetryRef.current) return;
    focusHostAfterRetryRef.current = false;
    buttonHost.focus({ preventScroll: true });
  }, [phase, buttonHost]);

  // Al enviar, el botón de Google se desmonta y el foco caería a body.
  useEffect(() => {
    if (phase === 'submitting') submittingRef.current?.focus({ preventScroll: true });
  }, [phase]);

  // Mientras la hoja inferior está visible, el desplazamiento por foco (Tab)
  // deja libre su altura real y la cabecera fija.
  const sheetVisible =
    selected !== null && (phase === 'open' || phase === 'submitting' || phase === 'error');
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheetVisible || !sheet) return;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty(
        '--vote-sheet-h',
        Math.ceil(sheet.getBoundingClientRect().height) + 'px',
      );
    };
    apply();
    root.style.scrollPaddingBottom = 'calc(var(--vote-sheet-h, 0px) + 1rem)';
    root.style.scrollPaddingTop = 'calc(var(--header-h, 4rem) + 1rem)';
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply);
    observer?.observe(sheet);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--vote-sheet-h');
      root.style.scrollPaddingBottom = '';
      root.style.scrollPaddingTop = '';
    };
  }, [sheetVisible]);

  const startGis = useCallback(() => {
    setGis('loading');
    loadGis()
      .then(() => {
        if (mountedRef.current) setGis('ready');
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setGis('failed');
        setErrorCode('network');
        setPhase('error');
        // Sin anuncio: el foco va al titular del error y lo lee una sola vez.
        setAnnouncement('');
        setFocusRequest((n) => n + 1);
        emit('vote_error', 'network');
      });
  }, []);

  // Respuesta de Google → POST al endpoint → éxito o error.
  submitRef.current = (credential) => {
    const candidate = candidates.find((c) => c.id === selectedRef.current);
    if (!candidate) return;

    const fail = (code: VoteErrorCode) => {
      emit('vote_error', code);
      if (code === 'already_voted') {
        // El servidor no dice por quién votó esa cuenta: se recuerda sin nombre.
        writeStorage(storageKey, '1');
        setVotedName(null);
        setPhase('voted');
      } else if (code === 'closed') {
        setPhase('closed');
      } else if (code === 'not_open') {
        setPhase('upcoming');
      } else {
        setErrorCode(code);
        setPhase('error');
      }
      // Sin aria-live: el foco va al titular y lo lee una sola vez.
      setAnnouncement('');
      setFocusRequest((n) => n + 1);
    };

    if (!credential) {
      fail('invalid_token');
      return;
    }

    setPhase('submitting');
    setAnnouncement('');

    void (async () => {
      let outcome: VoteOutcome;
      try {
        const res = await fetch(VOTE_ENDPOINT, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ candidate: candidate.id, credential }),
        });
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        outcome = parseVoteResponse(res.status, body);
      } catch {
        outcome = { kind: 'error', code: 'network' };
      }
      if (!mountedRef.current) return;

      if (outcome.kind === 'success') {
        // Solo la marca, nunca el candidato: en un celular compartido nadie más
        // debe poder ver por quién se votó. El nombre vive en memoria esta sesión.
        writeStorage(storageKey, '1');
        setVotedName(candidate.shortName);
        setPhase('success');
        setAnnouncement('¡Gracias! Tu voto por ' + candidate.shortName + ' quedó registrado.');
        setFocusRequest((n) => n + 1);
        emit('vote_complete', 'ok');
      } else {
        fail(outcome.code);
      }
    })();
  };

  // Botón oficial de Google: se pinta cada vez que aparece su contenedor.
  useEffect(() => {
    if (gis !== 'ready' || !buttonHost || phase !== 'open') return;
    const id = gsi();
    if (!id || !PUBLIC_GOOGLE_CLIENT_ID) return;
    if (!initializedRef.current) {
      id.initialize({
        client_id: PUBLIC_GOOGLE_CLIENT_ID,
        callback: (response: { credential?: string }) => submitRef.current(response?.credential),
        ux_mode: 'popup',
        auto_select: false,
        use_fedcm_for_button: true,
        context: 'use',
      });
      initializedRef.current = true;
    }
    const width = buttonHost.clientWidth > 0 ? Math.min(400, buttonHost.clientWidth) : 320;
    buttonHost.replaceChildren();
    id.renderButton(buttonHost, {
      type: 'standard',
      theme: 'filled_black',
      size: 'large',
      text: 'continue_with',
      shape: 'pill',
      logo_alignment: 'left',
      locale: 'es',
      width: String(width),
      click_listener: () => emit('vote_start', 'google'),
    });
  }, [gis, buttonHost, phase]);

  function choose(id: string) {
    if (!canSelect) return;
    selectedRef.current = id;
    setSelectedId(id);
    const chosen = candidates.find((c) => c.id === id);
    if (chosen) {
      setAnnouncement(
        'Elegiste a ' + chosen.shortName + '. Confirma tu voto con Google, más abajo.',
      );
    }
    if (phase === 'error') {
      setErrorCode(null);
      setPhase('open');
      if (gis === 'failed') startGis();
    }
    if (!startedRef.current) {
      startedRef.current = true;
      emit('vote_start', 'elegir');
    }
    if (gis === 'idle') startGis();
  }

  function retry() {
    setErrorCode(null);
    setPhase('open');
    setAnnouncement('');
    focusHostAfterRetryRef.current = true;
    if (gis === 'failed') startGis();
  }

  async function copyLink() {
    const url = window.location.href;
    try {
      await window.navigator.clipboard.writeText(url);
      setCopyState('ok');
      setAnnouncement('Enlace copiado. Pégalo en tu navegador.');
      return;
    } catch {
      // Webviews sin permiso de portapapeles: se intenta a la antigua.
    }
    let ok = false;
    try {
      const area = document.createElement('textarea');
      area.value = url;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      ok = document.execCommand('copy');
      area.remove();
    } catch {
      ok = false;
    }
    setCopyState(ok ? 'ok' : 'fail');
    setAnnouncement(
      ok ? 'Enlace copiado. Pégalo en tu navegador.' : 'No se pudo copiar: copia el enlace a mano.',
    );
  }

  // Placa de estado, arriba de las tarjetas.
  function renderPlate() {
    if (phase === 'in-app') {
      return (
        <div
          data-premio-anchor
          className="scroll-mt-24 rounded-3xl border-2 border-(--oro-400) bg-(--oro-400)/10 p-5 sm:p-6"
        >
          <h3
            ref={plateHeadingRef}
            tabIndex={-1}
            className="font-display text-xl leading-tight font-extrabold text-white uppercase italic outline-none sm:text-2xl"
          >
            Para votar, abre esta página en tu navegador
          </h3>
          <p className="mt-2 max-w-2xl text-white/85">
            Google no permite iniciar sesión desde el navegador de Instagram o Facebook.{' '}
            {android ? (
              'Ábrela en Chrome o copia el enlace.'
            ) : (
              <>
                Toca <span aria-hidden="true">···</span>
                <span className="sr-only">el menú de tres puntos</span> y elige «Abrir en el
                navegador».
              </>
            )}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {android && (
              <a href={chromeIntentUrl(currentUrl)} className={GOLD_BUTTON_CLASS}>
                Abrir en Chrome
              </a>
            )}
            <button
              type="button"
              onClick={copyLink}
              className={android ? GHOST_BUTTON_CLASS : GOLD_BUTTON_CLASS}
            >
              {copyState === 'ok' ? 'Enlace copiado' : 'Copiar enlace'}
            </button>
          </div>
          {copyState === 'fail' && (
            <label className="mt-3 block text-sm text-white/85">
              Copia este enlace:
              <input
                readOnly
                value={currentUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="mt-1 block w-full rounded-xl border border-white/25 bg-black/40 px-3 py-2 text-white"
              />
            </label>
          )}
        </div>
      );
    }

    let icon: PlateIconKind | 'live' = 'info';
    let heading = 'Elige a tu deportista y confirma con tu cuenta de Google';
    let body = 'Cada cuenta de Google vota una sola vez.';
    let extra: ReactNode = null;

    if (phase === 'open' || phase === 'submitting' || phase === 'error') {
      icon = 'live';
      heading = 'Votación abierta';
      body = 'Toca la tarjeta de tu deportista. Cierra el ' + closesLabel.replace(/\.?$/, '.');
      if (remaining !== null) {
        heading = remaining <= 60_000 ? 'Último minuto para votar' : 'Últimos minutos para votar';
        extra = (
          <p className="mt-3 flex items-baseline gap-3 sm:ml-13">
            <span className="text-sm font-bold tracking-[0.18em] text-(--oro-300) uppercase">
              Cierra en
            </span>
            <span
              key={formatCountdown(remaining)}
              className="premio-tick premio-gold-text font-display text-4xl font-extrabold tabular-nums italic"
            >
              {formatCountdown(remaining)}
            </span>
          </p>
        );
      }
    } else if (phase === 'upcoming') {
      icon = 'clock';
      heading = 'La votación abre el ' + formatColombiaDateTime(opensAt);
      body = 'Mientras tanto, conoce a los nominados.';
    } else if (phase === 'closed') {
      const msg = voteErrorMessage('closed');
      icon = 'lock';
      heading = msg.title;
      body = msg.body;
    } else if (phase === 'unavailable') {
      heading = 'La votación no está disponible en este momento';
      body = 'Vuelve a intentarlo más tarde.';
    } else if (phase === 'voted') {
      icon = 'check';
      heading = votedName ? 'Ya votaste por ' + votedName : 'Ya votaste';
      body =
        '¡Gracias por apoyar a nuestros deportistas! Los resultados aparecen aquí al cierre: ' +
        closesLabel.replace(/\.?$/, '.');
      extra = (
        <div className="mt-4 flex flex-col gap-3 sm:ml-13 sm:flex-row sm:items-center">
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className={cx(WHATSAPP_CLASS, 'w-full sm:w-auto')}
          >
            <WhatsappIcon />
            Invitar por WhatsApp
          </a>
          {/* La marca es de este navegador, no de la cuenta: en un celular
              familiar otra persona puede votar con su propia cuenta. El
              servidor sigue decidiendo (409 si esa cuenta ya votó). */}
          <button
            type="button"
            onClick={voteWithAnotherAccount}
            className="min-h-11 rounded-full px-4 text-sm font-semibold text-(--oro-300) underline underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--oro-400)"
          >
            Votar con otra cuenta de Google
          </button>
        </div>
      );
    }

    return (
      <div
        data-premio-anchor
        className={cx(
          'min-h-[5.5rem] scroll-mt-24 rounded-3xl border p-5',
          phase === 'voted'
            ? 'border-(--oro-400)/70 bg-(--oro-400)/10'
            : 'border-white/12 bg-white/[0.04]',
        )}
      >
        <div className="flex gap-4">
          <span
            className={cx(
              'relative mt-0.5 grid size-9 shrink-0 place-items-center rounded-full',
              icon === 'live' ? 'bg-[#3ddc84]/15' : 'bg-(--oro-400)/15',
            )}
            aria-hidden="true"
          >
            {icon === 'live' ? (
              <>
                <span className="absolute size-3 rounded-full bg-[#3ddc84] opacity-60 motion-safe:animate-ping" />
                <span className="relative size-3 rounded-full bg-[#3ddc84]" />
              </>
            ) : (
              <PlateIcon kind={icon} />
            )}
          </span>
          <div className="min-w-0">
            <h3
              ref={plateHeadingRef}
              tabIndex={-1}
              className="font-display text-lg leading-snug font-extrabold text-white outline-none sm:text-xl"
            >
              {heading}
            </h3>
            <p className="mt-1 text-white/80">{body}</p>
          </div>
        </div>
        {extra}
      </div>
    );
  }

  // Hoja inferior: tu voto + Google.
  function renderSheet() {
    if (!selected || !(phase === 'open' || phase === 'submitting' || phase === 'error')) {
      return null;
    }
    const msg = errorCode ? voteErrorMessage(errorCode) : null;
    return (
      <div ref={sheetRef} className="sticky bottom-0 z-20 -mx-4 mt-6 sm:mx-0">
        <div className="rounded-t-[1.75rem] border border-b-0 border-(--oro-400)/45 bg-(--oro-ink)/95 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-18px_40px_-12px_rgb(0_0_0/0.7)] backdrop-blur-md transition duration-300 ease-out motion-reduce:transition-none sm:rounded-[1.75rem] sm:border-b sm:p-5 starting:translate-y-6 starting:opacity-0">
          <div className="sm:flex sm:items-center sm:gap-6">
            <div className="flex min-w-0 items-center gap-3 sm:flex-1">
              <img
                src={selected.image.src}
                srcSet={selected.image.srcSet}
                sizes="48px"
                width={selected.image.width}
                height={selected.image.height}
                alt=""
                className="aspect-[2/3] w-10 shrink-0 rounded-lg object-cover ring-2 ring-(--oro-400) sm:w-12"
              />
              <p className="min-w-0">
                <span className="block text-xs font-bold tracking-[0.18em] text-(--oro-300) uppercase">
                  Tu voto
                </span>
                <span className="font-display block truncate text-xl font-extrabold text-white uppercase italic sm:text-2xl">
                  {selected.shortName}
                </span>
              </p>
            </div>

            <div className="mt-3 sm:mt-0 sm:w-[min(100%,22rem)]">
              {phase === 'open' && (
                <div className="relative min-h-11">
                  <div
                    ref={setButtonHost}
                    tabIndex={-1}
                    className="flex min-h-11 justify-center outline-none sm:justify-end"
                  />
                  {gis !== 'ready' && (
                    <p className="absolute inset-0 flex items-center justify-center gap-2 rounded-full border border-white/20 text-sm text-white/80">
                      <Spinner />
                      Preparando Google…
                    </p>
                  )}
                </div>
              )}
              {phase === 'submitting' && (
                <p
                  ref={submittingRef}
                  tabIndex={-1}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-full bg-white/10 text-sm font-semibold text-white outline-none"
                >
                  <Spinner />
                  Registrando tu voto…
                </p>
              )}
              {phase === 'error' && msg && (
                <div className="rounded-2xl border border-[#ff8a80]/50 bg-[#ff8a80]/10 p-4">
                  <h3
                    ref={errorHeadingRef}
                    tabIndex={-1}
                    className="font-display font-extrabold text-white outline-none"
                  >
                    {msg.title}
                  </h3>
                  <p className="mt-1 text-sm text-white/85">{msg.body}</p>
                  {msg.retry && (
                    <button type="button" onClick={retry} className={cx(GOLD_BUTTON_CLASS, 'mt-3')}>
                      Intentar de nuevo
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-white/75 sm:text-sm">
            Usamos tu cuenta de Google solo para que cada persona vote una vez. No guardamos tu
            correo, nombre ni foto.{' '}
            <a
              href={POLICY_HREF}
              className="font-semibold text-(--oro-200) underline underline-offset-2 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--oro-300)"
            >
              Cómo tratamos tus datos
            </a>
          </p>
        </div>
      </div>
    );
  }

  const liveRegion = (
    <p role="status" aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  // Éxito: la celebración reemplaza a las tarjetas.
  if (phase === 'success' && selected) {
    return (
      <div className="premio-vote">
        <div
          data-premio-anchor
          className="relative scroll-mt-24 overflow-hidden rounded-[2rem] border border-(--oro-400)/60 bg-[radial-gradient(80%_60%_at_50%_0%,rgb(241_194_74/0.28),transparent_70%)] px-5 py-10 text-center sm:px-10 sm:py-14"
        >
          <SuccessConfetti />
          <img
            src={selected.image.src}
            srcSet={selected.image.srcSet}
            sizes="(min-width: 640px) 192px, 160px"
            width={selected.image.width}
            height={selected.image.height}
            alt={selected.firstName + ' ' + selected.lastName + ', pieza del Premio de Oro'}
            className="mx-auto aspect-[2/3] w-40 -rotate-3 rounded-2xl object-cover shadow-[0_24px_60px_-12px_rgb(241_194_74/0.55)] ring-2 ring-(--oro-400) sm:w-48"
          />
          <p className="mt-8 text-xs font-bold tracking-[0.22em] text-(--oro-300) uppercase">
            Voto registrado
          </p>
          <h3
            ref={successHeadingRef}
            tabIndex={-1}
            className="font-display mx-auto mt-3 max-w-xl text-3xl leading-tight font-extrabold text-balance text-white outline-none sm:text-4xl"
          >
            ¡Gracias! Tu voto por <span className="text-(--oro-300)">{selected.shortName}</span>{' '}
            quedó registrado
          </h3>
          <p className="mt-4 text-lg text-white/85">
            Los resultados aparecen en esta página al cierre: {closesLabel.replace(/\.?$/, '.')}
          </p>
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className={cx(WHATSAPP_CLASS, 'mt-8')}
          >
            <WhatsappIcon />
            Invitar por WhatsApp
          </a>
        </div>
        {liveRegion}
      </div>
    );
  }

  // Cerrada: la revelación de resultados reemplaza a la votación.
  if (phase === 'closed') {
    return (
      <div className="premio-vote">
        <GoldenAwardResults
          candidates={candidates}
          closesAt={closesAt}
          title={title}
          pageUrl={pageUrl}
          votedName={votedName}
          onAnnounce={setAnnouncement}
        />
        {liveRegion}
      </div>
    );
  }

  return (
    <div className="premio-vote">
      <div className="mb-5">
        <p className="text-xs font-bold tracking-[0.22em] text-(--oro-300) uppercase">
          {candidates.length} deportistas · un voto
        </p>
        <h2
          id={headingId}
          className="font-display mt-2 text-3xl font-extrabold tracking-tight text-white uppercase italic sm:text-4xl"
        >
          Los nominados
        </h2>
      </div>

      {renderPlate()}

      <div
        role="radiogroup"
        aria-labelledby={headingId}
        aria-disabled={canSelect ? undefined : true}
        className="mt-6 grid items-start gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4"
      >
        {candidates.map((c) => {
          const isSelected = c.id === selectedId;
          const dimmed = selectedId !== null && !isSelected;
          const inputId = uid + '-' + c.id;
          const nameId = inputId + '-nombre';
          const catId = inputId + '-categoria';
          return (
            <div
              key={c.id}
              className={cx(
                'relative flex flex-col rounded-[1.4rem] border bg-(--oro-panel) transition duration-300 ease-out motion-reduce:transition-none',
                'has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-offset-4 has-[input:focus-visible]:outline-(--oro-200)',
                isSelected
                  ? 'border-(--oro-400) shadow-[0_0_0_1px_var(--oro-400),0_22px_50px_-14px_rgb(241_194_74/0.55)] motion-safe:scale-[1.015]'
                  : 'border-white/10',
                canSelect && !isSelected && 'hover:border-(--oro-400)/50',
              )}
            >
              <label
                htmlFor={inputId}
                className={cx(
                  'grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-4 p-3 sm:grid-cols-1 sm:gap-0 sm:p-0',
                  canSelect ? 'cursor-pointer' : 'cursor-default',
                )}
              >
                <input
                  type="radio"
                  id={inputId}
                  name={uid + '-voto'}
                  value={c.id}
                  checked={isSelected}
                  disabled={!canSelect}
                  onChange={() => choose(c.id)}
                  aria-labelledby={nameId}
                  aria-describedby={catId}
                  className="sr-only"
                />
                <span className="relative block overflow-hidden rounded-2xl sm:rounded-t-[1.3rem] sm:rounded-b-none">
                  <img
                    src={c.image.src}
                    srcSet={c.image.srcSet}
                    sizes={c.image.sizes}
                    width={c.image.width}
                    height={c.image.height}
                    alt={c.firstName + ' ' + c.lastName + ', pieza del Premio de Oro'}
                    loading="lazy"
                    decoding="async"
                    className={cx(
                      'block aspect-[2/3] w-full object-cover transition-opacity duration-300 motion-reduce:transition-none',
                      dimmed && 'opacity-50',
                    )}
                  />
                  <span
                    aria-hidden="true"
                    className={cx(
                      'absolute top-2 right-2 grid size-9 place-items-center rounded-full bg-(--oro-400) text-(--oro-ink) shadow-lg ring-2 ring-(--oro-ink) transition duration-300 ease-out motion-reduce:transition-none sm:top-3 sm:right-3 sm:size-11',
                      isSelected ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
                    )}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="size-5 sm:size-6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </span>
                </span>
                <span className="flex min-w-0 flex-col justify-center gap-2.5 sm:px-4 sm:pt-4 sm:pb-2">
                  <span
                    id={nameId}
                    className="font-display leading-[0.98] font-extrabold tracking-tight uppercase italic"
                  >
                    <span className="block text-lg text-white sm:text-xl">{c.firstName}</span>{' '}
                    <span className="block text-lg text-(--oro-300) sm:text-xl">{c.lastName}</span>
                  </span>
                  <span className="w-fit rounded-full border border-(--oro-400)/55 px-2.5 py-1 text-[0.7rem] leading-none font-bold tracking-[0.16em] text-(--oro-200) uppercase">
                    {c.category}
                  </span>
                  <span id={catId} className="sr-only">
                    Categoría {c.category}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cx(
                      'flex min-h-5 items-center gap-1.5 text-sm font-bold',
                      isSelected ? 'text-(--oro-300)' : 'text-white/70',
                    )}
                  >
                    {isSelected ? '★ Tu elección' : canSelect ? 'Toca para elegir' : ''}
                  </span>
                </span>
              </label>

              <details className="group mx-3 border-t border-white/10 sm:mx-4">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg py-2 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--oro-300) [&::-webkit-details-marker]:hidden">
                  <span>
                    Palmarés<span className="sr-only"> de {c.shortName}</span>
                    <span className="font-normal text-white/70">
                      {' '}
                      · {competitionsLabel(c.record.length)}
                    </span>
                  </span>
                  <svg
                    viewBox="0 0 24 24"
                    className="size-4 shrink-0 text-(--oro-300) transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </summary>
                <ul className="space-y-4 pt-1 pb-4">
                  {c.record.map((r) => (
                    <li key={r.competition}>
                      <p className="text-[0.72rem] font-bold tracking-[0.14em] text-(--oro-300) uppercase">
                        {r.competition}
                      </p>
                      <ul className="mt-1.5 space-y-1.5">
                        {r.results.map((res, i) => (
                          <li key={i} className="flex gap-2 text-sm leading-snug text-white/90">
                            <MedalIcon medal={res.medal} />
                            <span>
                              <span className="sr-only">{MEDAL_LABELS[res.medal]}: </span>
                              {res.text}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          );
        })}
      </div>

      {renderSheet()}

      {liveRegion}
    </div>
  );
}
