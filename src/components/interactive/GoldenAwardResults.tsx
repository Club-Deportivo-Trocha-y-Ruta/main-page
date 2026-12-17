import { useEffect, useRef, useState } from 'react';
import SuccessConfetti from './SuccessConfetti';
import {
  formatColombiaDateTime,
  formatPercent,
  ordinal,
  parseResultsResponse,
  rankResults,
  votesLabel,
  type RankedResults,
} from '@lib/golden-award';
import { shareUrl } from '@lib/utm';

// ─── Revelación de resultados del Premio de Oro ─────────────────────────────
//
// La monta GoldenAwardVote cuando la votación cierra (por su temporizador, al
// cargar la página ya cerrada o cuando vote.php responde `closed`). Pide los
// conteos a results.php, que antes de la hora del servidor responde
// `not_closed`: si el reloj del visitante va adelantado, se reintenta.
//
// La revelación va en tiempos: suspenso («Contando los votos…»), la tabla de
// abajo hacia arriba (último puesto primero, barra que crece y votos que
// cuentan) y, al final, el ganador con destello y confeti. Solo transform y
// opacity; con prefers-reduced-motion (o sin matchMedia) se pinta el estado
// final de una vez y sin confeti. Las filas existen desde el principio (no
// mueven el layout): las que aún no se revelan van invisibles e `inert`.

const RESULTS_ENDPOINT = '/api/premio-oro/results.php';
const RETRY_MS = 3000;
const MAX_RETRIES = 40;
const SUSPENSE_MS = 2600;
const ROW_STEP_MS = 900;
const DRUMROLL_MS = 1400;

export interface ResultsCandidate {
  id: string;
  firstName: string;
  lastName: string;
  shortName: string;
  category: string;
  image: { src: string; srcSet: string; width: number; height: number };
}

export interface GoldenAwardResultsProps {
  candidates: ResultsCandidate[];
  closesAt: string;
  title: string;
  pageUrl: string;
  /** Nombre por el que votó este navegador, si lo recuerda. */
  votedName: string | null;
  onAnnounce: (text: string) => void;
}

type Load =
  | { status: 'loading' }
  | { status: 'ready'; ranked: RankedResults<ResultsCandidate> }
  | { status: 'error' };

/** Etapas de la revelación: 0 suspenso, 1..n filas reveladas, n+1 redoble, n+2 ganador. */
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** Cuenta de 0 a `target` mientras `active`; sin animación devuelve el valor final. */
function useCountUp(target: number, active: boolean, animate: boolean, duration = 1300): number {
  const [value, setValue] = useState(animate ? 0 : target);
  useEffect(() => {
    if (!animate) {
      setValue(target);
      return;
    }
    if (!active) {
      setValue(0);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      setValue(Math.round(target * eased));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, active, animate, duration]);
  return value;
}

const WHATSAPP_CLASS =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#25D366] px-6 py-3 font-bold text-surface-dark transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#25D366] motion-reduce:transition-none motion-reduce:hover:scale-100';

const GHOST_BUTTON_CLASS =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/35 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:border-(--oro-300) hover:text-(--oro-200) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--oro-300)';

const GOLD_BUTTON_CLASS =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-(--oro-400) px-5 py-2.5 text-sm font-bold text-(--oro-ink) transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--oro-300) motion-reduce:transition-none motion-reduce:hover:scale-100';

export default function GoldenAwardResults({
  candidates,
  closesAt,
  title,
  pageUrl,
  votedName,
  onAnnounce,
}: GoldenAwardResultsProps) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [stage, setStage] = useState(0);
  const [replay, setReplay] = useState(0);
  const [animate] = useState(() => !prefersReducedMotion());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const announcedRef = useRef(false);

  // Carga con reintentos si el servidor aún no cierra; el suspenso dura al menos SUSPENSE_MS.
  useEffect(() => {
    let cancelled = false;
    let retryTimer = 0;
    const started = Date.now();
    let tries = 0;

    const run = async () => {
      let parsed: ReturnType<typeof parseResultsResponse>;
      try {
        const res = await fetch(RESULTS_ENDPOINT, {
          headers: { Accept: 'application/json' },
          credentials: 'same-origin',
        });
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        parsed = parseResultsResponse(res.status, body);
      } catch {
        parsed = { kind: 'error' };
      }
      if (cancelled) return;
      if (parsed.kind === 'not_closed' && tries < MAX_RETRIES) {
        tries += 1;
        retryTimer = window.setTimeout(run, RETRY_MS);
        return;
      }
      if (parsed.kind !== 'ready') {
        setLoad({ status: 'error' });
        return;
      }
      const ranked = rankResults(parsed.tally, candidates);
      const wait = animate ? Math.max(0, SUSPENSE_MS - (Date.now() - started)) : 0;
      retryTimer = window.setTimeout(() => {
        if (!cancelled) setLoad({ status: 'ready', ranked });
      }, wait);
    };
    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
    // candidates y animate no cambian; attempt fuerza un reintento manual.
  }, [attempt]);

  const ranked = load.status === 'ready' ? load.ranked : null;
  const others = ranked ? ranked.rows.filter((r) => !r.isWinner) : [];
  const finalStage = others.length + 2;

  // Secuencia de revelación.
  useEffect(() => {
    if (!ranked) return;
    if (!animate) {
      setStage(finalStage);
      return;
    }
    setStage(0);
    const timers: number[] = [];
    let t = 400;
    for (let i = 1; i <= others.length; i += 1) {
      timers.push(window.setTimeout(() => setStage(i), t));
      t += ROW_STEP_MS;
    }
    timers.push(window.setTimeout(() => setStage(others.length + 1), t));
    t += DRUMROLL_MS;
    timers.push(window.setTimeout(() => setStage(finalStage), t));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [ranked, replay]);

  // Foco al titular cuando llegan los resultados; un solo anuncio al final.
  useEffect(() => {
    if (ranked) headingRef.current?.focus({ preventScroll: true });
  }, [ranked]);

  useEffect(() => {
    if (!ranked || stage < finalStage || announcedRef.current) return;
    announcedRef.current = true;
    if (ranked.total === 0) {
      onAnnounce('La votación cerró sin votos registrados.');
      return;
    }
    const lines = ranked.rows.map(
      (r) =>
        ordinal(r.position) +
        ' puesto: ' +
        r.candidate.shortName +
        ', ' +
        votesLabel(r.votes) +
        ', ' +
        formatPercent(r.percent),
    );
    onAnnounce('Resultados del ' + title + '. ' + lines.join('. ') + '.');
  }, [ranked, stage, finalStage]);

  const closesLabel = formatColombiaDateTime(closesAt);
  const shareText = 'Estos son los resultados del ' + title + '.';
  const whatsappHref =
    'https://wa.me/?text=' + encodeURIComponent(shareText + ' ' + shareUrl(pageUrl, 'whatsapp'));

  // ── Suspenso / error ──────────────────────────────────────────────────────
  if (!ranked) {
    const failed = load.status === 'error';
    return (
      <div
        data-premio-anchor
        className="relative scroll-mt-24 overflow-hidden rounded-[2rem] border border-(--oro-400)/40 bg-white/[0.03] px-5 py-12 text-center sm:py-16"
      >
        <p className="text-xs font-bold tracking-[0.24em] text-(--oro-300) uppercase">
          La votación cerró · {closesLabel}
        </p>
        <h3 className="font-display mt-3 text-3xl font-extrabold text-white uppercase italic sm:text-4xl">
          {failed ? 'No pudimos traer los resultados' : 'Contando los votos…'}
        </h3>
        {failed ? (
          <>
            <p className="mt-3 text-white/80">Revisa tu conexión e inténtalo de nuevo.</p>
            <button
              type="button"
              onClick={() => {
                setLoad({ status: 'loading' });
                setAttempt((n) => n + 1);
              }}
              className={cx(GOLD_BUTTON_CLASS, 'mt-6')}
            >
              Intentar de nuevo
            </button>
          </>
        ) : (
          <div
            className="premio-shuffle mt-8 flex justify-center gap-3 sm:gap-5"
            aria-hidden="true"
          >
            {candidates.map((c, i) => (
              <img
                key={c.id}
                src={c.image.src}
                srcSet={c.image.srcSet}
                sizes="96px"
                width={c.image.width}
                height={c.image.height}
                alt=""
                style={{ animationDelay: i * 140 + 'ms' }}
                className="premio-shuffle-item aspect-[2/3] w-16 rounded-xl object-cover ring-1 ring-(--oro-400)/50 sm:w-24"
              />
            ))}
          </div>
        )}
        {!failed && <div className="premio-sweep" aria-hidden="true" />}
      </div>
    );
  }

  // ── Resultados ────────────────────────────────────────────────────────────
  const winnerShown = stage >= finalStage;
  const drumroll = stage === others.length + 1;
  const topVotes = ranked.rows[0]?.votes ?? 0;
  const tie = ranked.winners.length > 1;

  return (
    <div data-premio-anchor className="scroll-mt-24">
      <div className="text-center">
        <p className="text-xs font-bold tracking-[0.24em] text-(--oro-300) uppercase">
          Resultados oficiales de la votación
        </p>
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="font-display mx-auto mt-3 max-w-3xl text-3xl leading-tight font-extrabold text-balance text-white uppercase italic outline-none sm:text-5xl"
        >
          {ranked.total === 0
            ? 'La votación cerró sin votos registrados'
            : tie
              ? 'Empate en el primer lugar del ' + title
              : 'Y el ' + title + ' es para…'}
        </h3>
      </div>

      {ranked.total > 0 && (
        <div className="relative mt-10">
          <div className={cx('premio-winner-glow', winnerShown && 'is-on')} aria-hidden="true" />
          {!winnerShown && (
            <div
              className={cx(
                'mx-auto grid aspect-[2/3] w-44 place-items-center rounded-[1.5rem] border-2 border-dashed border-(--oro-400)/50 sm:w-56',
                drumroll && 'premio-drumroll',
              )}
              aria-hidden="true"
            >
              <span className="premio-gold-text font-display inline-block pr-[0.18em] pl-[0.05em] text-7xl font-extrabold italic">
                ?
              </span>
            </div>
          )}
          {winnerShown && (
            <div
              className={cx(
                'relative flex flex-wrap justify-center gap-8',
                animate && 'premio-winner-in',
              )}
            >
              <SuccessConfetti key={replay} />
              {ranked.winners.map((w) => (
                <WinnerCard key={w.candidate.id} row={w} animate={animate} active={winnerShown} />
              ))}
            </div>
          )}
        </div>
      )}

      {others.length > 0 && (
        <ol className="mx-auto mt-12 max-w-3xl space-y-3" aria-label="Clasificación">
          {ranked.rows.map((r) => {
            if (r.isWinner) return null;
            // Se revela de abajo hacia arriba: el último de la lista entra primero.
            const order = others.length - others.indexOf(r);
            const shown = stage >= order;
            return (
              <ResultRow
                key={r.candidate.id}
                row={r}
                shown={shown}
                animate={animate}
                ratio={topVotes > 0 ? r.votes / topVotes : 0}
              />
            );
          })}
        </ol>
      )}

      <div
        className={cx(
          'mx-auto mt-10 max-w-3xl border-t border-white/12 pt-6 text-center transition-opacity duration-700 motion-reduce:transition-none',
          winnerShown ? 'opacity-100' : 'opacity-0',
        )}
      >
        <p className="text-white/80">
          <strong className="text-white">{votesLabel(ranked.total)}</strong> en total · una cuenta
          de Google, un voto · cerró el {closesLabel}
        </p>
        {votedName && <p className="mt-1 text-sm text-(--oro-200)">Tu voto fue por {votedName}.</p>}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className={WHATSAPP_CLASS}
          >
            Compartir resultados
          </a>
          {animate && ranked.total > 0 && (
            <button
              type="button"
              onClick={() => setReplay((n) => n + 1)}
              className={GHOST_BUTTON_CLASS}
            >
              Ver de nuevo
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function WinnerCard({
  row,
  animate,
  active,
}: {
  row: RankedResults<ResultsCandidate>['rows'][number];
  animate: boolean;
  active: boolean;
}) {
  const votes = useCountUp(row.votes, active, animate);
  const c = row.candidate;
  return (
    <div className="premio-winner-card relative w-56 text-center sm:w-64">
      <div className="premio-shine relative mx-auto overflow-hidden rounded-[1.5rem] shadow-[0_30px_80px_-20px_rgb(241_194_74/0.7)] ring-2 ring-(--oro-400)">
        <img
          src={c.image.src}
          srcSet={c.image.srcSet}
          sizes="256px"
          width={c.image.width}
          height={c.image.height}
          alt={c.firstName + ' ' + c.lastName + ', pieza del Premio de Oro'}
          className="block aspect-[2/3] w-full object-cover"
        />
        <span className="font-display absolute top-3 left-3 grid size-12 place-items-center rounded-full bg-(--oro-400) text-lg font-extrabold text-(--oro-ink) italic shadow-lg ring-2 ring-(--oro-ink)">
          {ordinal(row.position)}
        </span>
      </div>
      <p className="font-display mt-5 leading-[0.95] font-extrabold uppercase italic">
        <span className="block text-2xl text-white sm:text-3xl">{c.firstName}</span>
        <span className="premio-gold-text block pr-[0.1em] text-2xl sm:text-3xl">{c.lastName}</span>
      </p>
      <p className="mt-2 text-xs font-bold tracking-[0.18em] text-(--oro-200) uppercase">
        {c.category}
      </p>
      <p className="mt-3 text-white">
        <span className="font-display text-4xl font-extrabold tabular-nums">{votes}</span>{' '}
        <span className="text-white/80">
          {row.votes === 1 ? 'voto' : 'votos'} · {formatPercent(row.percent)}
        </span>
      </p>
    </div>
  );
}

function ResultRow({
  row,
  shown,
  animate,
  ratio,
}: {
  row: RankedResults<ResultsCandidate>['rows'][number];
  shown: boolean;
  animate: boolean;
  ratio: number;
}) {
  const votes = useCountUp(row.votes, shown, animate, 900);
  const c = row.candidate;
  return (
    <li
      aria-hidden={shown ? undefined : true}
      inert={!shown}
      className={cx(
        'flex items-center gap-3 rounded-2xl border border-white/10 bg-(--oro-panel) p-3 transition duration-700 ease-out motion-reduce:transition-none sm:gap-4 sm:p-4',
        shown ? 'translate-x-0 opacity-100' : '-translate-x-6 opacity-0',
      )}
    >
      <span className="font-display w-12 shrink-0 text-center text-2xl font-extrabold text-(--oro-300) italic">
        {ordinal(row.position)}
      </span>
      <img
        src={c.image.src}
        srcSet={c.image.srcSet}
        sizes="48px"
        width={c.image.width}
        height={c.image.height}
        alt=""
        className="aspect-[2/3] w-10 shrink-0 rounded-lg object-cover sm:w-12"
      />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline justify-between gap-3" aria-hidden="true">
          <span className="font-display min-w-0 pr-[0.1em] text-base leading-tight font-extrabold text-balance text-white uppercase italic sm:text-lg">
            {c.firstName} <span className="text-(--oro-300)">{c.lastName}</span>
          </span>
          <span className="shrink-0 text-sm text-white/85 tabular-nums">
            <strong className="text-white">{votes}</strong> · {formatPercent(row.percent)}
          </span>
        </p>
        <span className="sr-only">
          {ordinal(row.position)} puesto: {c.shortName}, {votesLabel(row.votes)},{' '}
          {formatPercent(row.percent)}
        </span>
        <span
          className="mt-2 block h-2.5 overflow-hidden rounded-full bg-white/10"
          aria-hidden="true"
        >
          <span
            className="block h-full origin-left rounded-full bg-linear-to-r from-(--oro-600) via-(--oro-400) to-(--oro-200) transition-transform delay-150 duration-1000 ease-out motion-reduce:transition-none"
            style={{ transform: 'scaleX(' + (shown ? ratio : 0) + ')' }}
          />
        </span>
      </div>
    </li>
  );
}
