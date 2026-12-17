import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import GoldenAwardVote, { type VoteCandidate } from '../GoldenAwardVote';

// ─── Datos de prueba ────────────────────────────────────────────────────────
// Ventana abierta alrededor de "ahora": así no hace falta congelar el reloj
// (y user-event sigue funcionando con temporizadores reales).
const DAY = 24 * 60 * 60 * 1000;
const PAST = new Date(Date.now() - DAY).toISOString();
const FUTURE = new Date(Date.now() + DAY).toISOString();
const LONG_AGO = new Date(Date.now() - 3 * DAY).toISOString();

const image = {
  src: '/_astro/pieza.webp',
  srcSet: '/_astro/pieza-240.webp 240w, /_astro/pieza-480.webp 480w',
  sizes: '40vw',
  width: 1024,
  height: 1536,
};

const candidates: VoteCandidate[] = [
  {
    id: 'ana-uno',
    firstName: 'Ana María',
    lastName: 'Uno Prueba',
    shortName: 'Ana María',
    category: 'Prejuvenil',
    image,
    record: [
      {
        competition: 'Copa Valle',
        results: [
          { medal: 'oro', text: '1 medalla de oro' },
          { medal: 'destacado', text: '4.º puesto en la general' },
        ],
      },
    ],
  },
  {
    id: 'beto-dos',
    firstName: 'Beto',
    lastName: 'Dos Prueba',
    shortName: 'Beto',
    category: 'Infantil',
    image,
    record: [
      { competition: "Copa Let's Go", results: [{ medal: 'plata', text: '1 medalla de plata' }] },
    ],
  },
  {
    id: 'caro-tres',
    firstName: 'Carolina',
    lastName: 'Tres Prueba',
    shortName: 'Carolina',
    category: 'Prejuvenil',
    image,
    record: [
      { competition: 'Copa Valle', results: [{ medal: 'bronce', text: '1 medalla de bronce' }] },
    ],
  },
];

const PAGE_URL = 'https://clubdeportivotrochayruta.org/premio-de-oro-2026';
const STORAGE_KEY = 'trocha-premio-oro-2026-voted';
const GSI_SRC = 'https://accounts.google.com/gsi/client';

function renderVote(overrides: Partial<Parameters<typeof GoldenAwardVote>[0]> = {}) {
  return render(
    <GoldenAwardVote
      pollId="oro-2026"
      opensAt={PAST}
      closesAt={FUTURE}
      candidates={candidates}
      pageUrl={PAGE_URL}
      title="Premio Trocha y Ruta de Oro 2026"
      {...overrides}
    />,
  );
}

// ─── Dobles ─────────────────────────────────────────────────────────────────

type TestWindow = Window & {
  google?: unknown;
  __trochaEmit?: unknown;
};

/** Google Identity Services falso: guarda la config y pinta un botón. */
function stubGoogle() {
  let config: { callback?: (r: { credential?: string }) => void } = {};
  const initialize = vi.fn((cfg: typeof config) => {
    config = cfg;
  });
  const renderButton = vi.fn((parent: HTMLElement, _options: Record<string, unknown>) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Continuar con Google';
    parent.appendChild(b);
  });
  (window as TestWindow).google = { accounts: { id: { initialize, renderButton } } };
  return {
    initialize,
    renderButton,
    signIn: (credential = 'jwt-de-prueba') => config.callback?.({ credential }),
  };
}

function stubFetch(impl: () => Promise<unknown>) {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const jsonResponse = (status: number, body: unknown) =>
  Promise.resolve({ status, json: () => Promise.resolve(body) });

function stubUserAgent(ua: string) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua);
}

const gsiScripts = () => document.querySelectorAll('script[src="' + GSI_SRC + '"]');

async function waitForOpen() {
  await screen.findByRole('heading', { name: 'Votación abierta' });
}

describe('GoldenAwardVote', () => {
  let emit: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    emit = vi.fn();
    (window as TestWindow).__trochaEmit = emit;
    window.localStorage.clear();
  });

  afterEach(() => {
    delete (window as TestWindow).google;
    delete (window as TestWindow).__trochaEmit;
    gsiScripts().forEach((s) => s.remove());
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // ─── Accesibilidad y estructura ───────────────────────────────────────────

  it('no tiene violaciones de axe con la votación abierta', async () => {
    const { container } = renderVote();
    await waitForOpen();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('pinta cada candidatura con su pieza, categoría y palmarés en texto', async () => {
    renderVote();
    await waitForOpen();
    const group = screen.getByRole('radiogroup', { name: 'Los nominados' });
    expect(within(group).getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: 'Ana María Uno Prueba' })).toHaveAccessibleDescription(
      'Categoría Prejuvenil',
    );
    expect(
      screen.getByAltText('Ana María Uno Prueba, pieza del Premio de Oro'),
    ).toBeInTheDocument();
    // La medalla no depende solo del color: lleva su nombre en texto.
    expect(screen.getByText('1 medalla de oro').parentElement).toHaveTextContent(
      'Oro: 1 medalla de oro',
    );
  });

  it('no descarga Google Identity Services hasta que hay una elección', async () => {
    const user = userEvent.setup();
    renderVote();
    await waitForOpen();
    expect(gsiScripts()).toHaveLength(0);
    await user.click(screen.getByRole('radio', { name: 'Beto Dos Prueba' }));
    expect(gsiScripts()).toHaveLength(1);
    // Otra elección no vuelve a pedir el script.
    await user.click(screen.getByRole('radio', { name: 'Carolina Tres Prueba' }));
    expect(gsiScripts()).toHaveLength(1);
  });

  // ─── Teclado ──────────────────────────────────────────────────────────────

  it('se elige con el teclado: Espacio marca y las flechas cambian la elección', async () => {
    const user = userEvent.setup();
    stubGoogle();
    renderVote();
    await waitForOpen();

    await user.tab();
    const first = screen.getByRole('radio', { name: 'Ana María Uno Prueba' });
    expect(first).toHaveFocus();
    await user.keyboard(' ');
    expect(first).toBeChecked();
    expect(await screen.findByText('Tu voto')).toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    const second = screen.getByRole('radio', { name: 'Beto Dos Prueba' });
    expect(second).toBeChecked();
    expect(second).toHaveFocus();
    expect(first).not.toBeChecked();

    // Tab sale del grupo hacia lo siguiente en el DOM (el palmarés y luego la hoja).
    expect(emit).toHaveBeenCalledWith('vote_start', { content_id: 'elegir' });
    expect(emit.mock.calls.filter(([name]) => name === 'vote_start')).toHaveLength(1);
  });

  // ─── Estados que no admiten voto ──────────────────────────────────────────

  it('con el voto guardado en este navegador dice «Ya votaste» y no ofrece formulario', async () => {
    window.localStorage.setItem(STORAGE_KEY, '1');
    renderVote();
    expect(await screen.findByRole('heading', { name: 'Ya votaste' })).toBeInTheDocument();
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled());
    expect(screen.getByRole('link', { name: /Invitar por WhatsApp/ })).toHaveAttribute(
      'href',
      expect.stringContaining('utm_source%3Dwhatsapp'),
    );
  });

  // ─── Cierre y resultados ──────────────────────────────────────────────────

  const RESULTS_OK = {
    ok: true,
    total: 10,
    results: [
      { candidate: 'ana-uno', votes: 2 },
      { candidate: 'beto-dos', votes: 5 },
      { candidate: 'caro-tres', votes: 3 },
    ],
  };

  it('con la ventana cerrada muestra los resultados ordenados, sin votación', async () => {
    const fetchMock = stubFetch(() => jsonResponse(200, RESULTS_OK));
    const { container } = renderVote({ opensAt: LONG_AGO, closesAt: PAST });
    const heading = await screen.findByRole('heading', {
      name: 'Y el Premio Trocha y Ruta de Oro 2026 es para…',
    });
    await waitFor(() => expect(heading).toHaveFocus());
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('/api/premio-oro/results.php');
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.getByAltText('Beto Dos Prueba, pieza del Premio de Oro')).toBeInTheDocument();
    const rows = within(screen.getByRole('list', { name: 'Clasificación' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('2.º puesto: Carolina, 3 votos, 30 %'),
      expect.stringContaining('3.º puesto: Ana María, 2 votos, 20 %'),
    ]);
    expect(screen.getByText(/en total/)).toHaveTextContent('10 votos en total');
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/1\.º puesto: Beto, 5 votos, 50 %/),
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it('en empate lo dice y muestra a los dos en el primer lugar', async () => {
    stubFetch(() =>
      jsonResponse(200, {
        ok: true,
        total: 8,
        results: [
          { candidate: 'ana-uno', votes: 4 },
          { candidate: 'beto-dos', votes: 4 },
          { candidate: 'caro-tres', votes: 0 },
        ],
      }),
    );
    renderVote({ opensAt: LONG_AGO, closesAt: PAST });
    expect(
      await screen.findByRole('heading', { name: /Empate en el primer lugar/ }),
    ).toBeInTheDocument();
    expect(
      await screen.findByAltText('Ana María Uno Prueba, pieza del Premio de Oro'),
    ).toBeInTheDocument();
    expect(screen.getByAltText('Beto Dos Prueba, pieza del Premio de Oro')).toBeInTheDocument();
  });

  it('si el servidor aún no cierra, reintenta hasta tener resultados', async () => {
    let calls = 0;
    const fetchMock = stubFetch(() => {
      calls += 1;
      return calls === 1
        ? jsonResponse(403, { ok: false, error: 'not_closed' })
        : jsonResponse(200, RESULTS_OK);
    });
    renderVote({ opensAt: LONG_AGO, closesAt: PAST });
    expect(
      await screen.findByRole(
        'heading',
        { name: 'Y el Premio Trocha y Ruta de Oro 2026 es para…' },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('si falla la red ofrece reintentar', async () => {
    const user = userEvent.setup();
    let fail = true;
    stubFetch(() => (fail ? Promise.reject(new Error('offline')) : jsonResponse(200, RESULTS_OK)));
    renderVote({ opensAt: LONG_AGO, closesAt: PAST });
    expect(
      await screen.findByRole('heading', { name: 'No pudimos traer los resultados' }),
    ).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Intentar de nuevo' }));
    expect(
      await screen.findByRole('heading', { name: 'Y el Premio Trocha y Ruta de Oro 2026 es para…' }),
    ).toBeInTheDocument();
  });

  it('en los últimos 15 minutos muestra la cuenta regresiva', async () => {
    renderVote({ closesAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(
      await screen.findByRole('heading', { name: 'Últimos minutos para votar' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^(10:00|9:5\d)$/)).toBeInTheDocument();
  });

  it('a más de 15 minutos del cierre no hay cuenta regresiva', async () => {
    renderVote({ closesAt: new Date(Date.now() + 16 * 60_000).toISOString() });
    await waitForOpen();
    expect(screen.queryByText('Cierra en')).not.toBeInTheDocument();
  });

  it('a la hora de cierre pasa sola de la votación a los resultados', async () => {
    stubFetch(() => jsonResponse(200, RESULTS_OK));
    renderVote({ closesAt: new Date(Date.now() + 1500).toISOString() });
    expect(
      await screen.findByRole('heading', { name: 'Último minuto para votar' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Cierra en')).toBeInTheDocument();
    expect(
      await screen.findByRole(
        'heading',
        { name: 'Y el Premio Trocha y Ruta de Oro 2026 es para…' },
        { timeout: 4000 },
      ),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });

  it('antes de abrir anuncia cuándo abre', async () => {
    renderVote({ opensAt: FUTURE, closesAt: new Date(Date.now() + 2 * DAY).toISOString() });
    expect(await screen.findByRole('heading', { name: /La votación abre el/ })).toBeInTheDocument();
  });

  it('en el navegador de Instagram pide abrir la página fuera y no carga Google', async () => {
    const user = userEvent.setup();
    stubUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit Instagram 300.0');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { container } = renderVote();
    expect(
      await screen.findByRole('heading', { name: 'Para votar, abre esta página en tu navegador' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Abrir en el navegador/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Abrir en Chrome' })).not.toBeInTheDocument();

    // Las tarjetas se ven, pero no se puede elegir.
    const radio = screen.getByRole('radio', { name: 'Beto Dos Prueba' });
    expect(radio).toBeDisabled();
    await user.click(screen.getByAltText('Beto Dos Prueba, pieza del Premio de Oro'));
    expect(radio).not.toBeChecked();
    expect(gsiScripts()).toHaveLength(0);
    expect(screen.queryByText('Tu voto')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Copiar enlace' }));
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(await screen.findByRole('button', { name: 'Enlace copiado' })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('en Android ofrece abrir en Chrome con un intent', async () => {
    stubUserAgent('Mozilla/5.0 (Linux; Android 14) [FBAN/FB4A;FBAV/450.0]');
    renderVote();
    const link = await screen.findByRole('link', { name: 'Abrir en Chrome' });
    expect(link.getAttribute('href')).toMatch(/^intent:\/\//);
  });

  // ─── Flujo con Google y el servidor ───────────────────────────────────────

  it('flujo feliz: elige, confirma con Google, registra y celebra sin mandar el candidato a analítica', async () => {
    const user = userEvent.setup();
    const google = stubGoogle();
    const fetchMock = stubFetch(() => jsonResponse(200, { ok: true }));
    renderVote();
    await waitForOpen();

    await user.click(screen.getByRole('radio', { name: 'Carolina Tres Prueba' }));
    expect(await screen.findByRole('button', { name: 'Continuar con Google' })).toBeInTheDocument();
    expect(google.initialize).toHaveBeenCalledTimes(1);
    expect(google.initialize.mock.calls[0][0]).toMatchObject({
      client_id: 'test-client-id.apps.googleusercontent.com',
      ux_mode: 'popup',
      auto_select: false,
      use_fedcm_for_button: true,
      context: 'use',
    });
    expect(google.renderButton.mock.calls[0][1]).toMatchObject({
      theme: 'filled_black',
      text: 'continue_with',
      shape: 'pill',
      locale: 'es',
    });
    expect(screen.getByText(/No guardamos tu correo, nombre ni foto/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cómo tratamos tus datos' })).toHaveAttribute(
      'href',
      '/politica-de-tratamiento-de-datos',
    );

    await act(async () => {
      google.signIn('jwt-1');
    });

    const heading = await screen.findByRole('heading', {
      name: '¡Gracias! Tu voto por Carolina quedó registrado',
    });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText(/Los resultados aparecen en esta página al cierre/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Invitar por WhatsApp/ })).toHaveAttribute(
      'href',
      expect.stringMatching(/^https:\/\/wa\.me\/\?text=/),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/premio-oro/vote.php');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(JSON.parse(String(init.body))).toEqual({ candidate: 'caro-tres', credential: 'jwt-1' });

    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('1');
    expect(emit).toHaveBeenCalledWith('vote_complete', { content_id: 'ok' });
    // Nada de lo que va a analítica nombra al candidato.
    const sent = JSON.stringify(emit.mock.calls);
    expect(sent).not.toContain('caro-tres');
    expect(sent).not.toContain('Carolina');
  });

  it('un 409 muestra «Esta cuenta ya votó» y deja de ofrecer el voto', async () => {
    const user = userEvent.setup();
    const google = stubGoogle();
    stubFetch(() => jsonResponse(409, { ok: false, error: 'already_voted' }));
    renderVote();
    await waitForOpen();

    await user.click(screen.getByRole('radio', { name: 'Ana María Uno Prueba' }));
    await screen.findByRole('button', { name: 'Continuar con Google' });
    await act(async () => {
      google.signIn();
    });

    const heading = await screen.findByRole('heading', { name: 'Ya votaste' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByText('Tu voto')).not.toBeInTheDocument();
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled());
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('1');
    expect(emit).toHaveBeenCalledWith('vote_error', { content_id: 'already_voted' });
  });

  it('un fallo de red muestra el error con reintento y vuelve a ofrecer Google', async () => {
    const user = userEvent.setup();
    const google = stubGoogle();
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    renderVote();
    await waitForOpen();

    await user.click(screen.getByRole('radio', { name: 'Beto Dos Prueba' }));
    await screen.findByRole('button', { name: 'Continuar con Google' });
    await act(async () => {
      google.signIn();
    });

    const heading = await screen.findByRole('heading', { name: 'Sin conexión' });
    await waitFor(() => expect(heading).toHaveFocus());
    // Un solo anuncio: el foco en el titular; el aria-live queda vacío.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(emit).toHaveBeenCalledWith('vote_error', { content_id: 'network' });
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Intentar de nuevo' }));
    expect(await screen.findByRole('button', { name: 'Continuar con Google' })).toBeInTheDocument();
    expect(google.renderButton).toHaveBeenCalledTimes(2);
    expect(google.initialize).toHaveBeenCalledTimes(1);
  });

  it('«Votar con otra cuenta» vuelve a mostrar las candidaturas seleccionables', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(STORAGE_KEY, '1');
    renderVote();
    await screen.findByRole('heading', { name: 'Ya votaste' });
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled());

    await user.click(screen.getByRole('button', { name: 'Votar con otra cuenta de Google' }));
    await waitForOpen();
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeEnabled());
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('al elegir anuncia la elección y cómo confirmarla', async () => {
    const user = userEvent.setup();
    stubGoogle();
    renderVote();
    await waitForOpen();
    await user.click(screen.getByRole('radio', { name: 'Beto Dos Prueba' }));
    expect(screen.getByRole('status')).toHaveTextContent(
      'Elegiste a Beto. Confirma tu voto con Google, más abajo.',
    );
  });

  it('tras un error, cambiar de candidato no mueve el foco al encabezado', async () => {
    const user = userEvent.setup();
    const google = stubGoogle();
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    renderVote();
    await waitForOpen();

    await user.click(screen.getByRole('radio', { name: 'Beto Dos Prueba' }));
    await screen.findByRole('button', { name: 'Continuar con Google' });
    await act(async () => {
      google.signIn();
    });
    const heading = await screen.findByRole('heading', { name: 'Sin conexión' });
    await waitFor(() => expect(heading).toHaveFocus());

    const other = screen.getByRole('radio', { name: 'Carolina Tres Prueba' });
    act(() => other.focus());
    await user.keyboard(' ');
    expect(other).toBeChecked();
    await screen.findByRole('button', { name: 'Continuar con Google' });
    expect(other).toHaveFocus();
    expect(screen.queryByRole('heading', { name: 'Sin conexión' })).not.toBeInTheDocument();
  });

  it('«Intentar de nuevo» deja el foco en el contenedor del botón de Google', async () => {
    const user = userEvent.setup();
    const google = stubGoogle();
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    renderVote();
    await waitForOpen();
    await user.click(screen.getByRole('radio', { name: 'Beto Dos Prueba' }));
    await screen.findByRole('button', { name: 'Continuar con Google' });
    await act(async () => {
      google.signIn();
    });
    await user.click(await screen.findByRole('button', { name: 'Intentar de nuevo' }));
    const button = await screen.findByRole('button', { name: 'Continuar con Google' });
    await waitFor(() => expect(button.parentElement).toHaveFocus());
  });
});
