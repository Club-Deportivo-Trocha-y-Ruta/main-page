import { describe, expect, it } from 'vitest';
import {
  chromeIntentUrl,
  competitionsLabel,
  formatColombiaDate,
  formatColombiaDateTime,
  initialPhase,
  MEDAL_LABELS,
  readVotedFlag,
  splitAwardTitle,
  isAndroid,
  isInAppBrowser,
  parseVoteResponse,
  pollStatus,
  voteErrorMessage,
  votedStorageKey,
  formatCountdown,
  formatPercent,
  msUntilClose,
  ordinal,
  parseResultsResponse,
  rankResults,
  votesLabel,
} from '../golden-award';
import { premioSchema } from '../schemas';
import premioJson from '../../data/premio-oro-2026/premio.json';

const OPEN = '2026-12-17T00:00:00-05:00';
const CLOSE = '2026-12-31T23:59:59-05:00';

describe('pollStatus', () => {
  it('distingue antes, durante y después', () => {
    expect(pollStatus(new Date('2026-12-16T23:59:59-05:00'), OPEN, CLOSE)).toBe('upcoming');
    expect(pollStatus(new Date(OPEN), OPEN, CLOSE)).toBe('open');
    expect(pollStatus(new Date(Date.parse(CLOSE) - 1), OPEN, CLOSE)).toBe('open');
    expect(pollStatus(new Date(CLOSE), OPEN, CLOSE)).toBe('closed');
    expect(pollStatus(new Date('2027-01-01T00:00:00-05:00'), OPEN, CLOSE)).toBe('closed');
  });
});

describe('parseVoteResponse', () => {
  it('éxito solo con 200 y ok:true', () => {
    expect(parseVoteResponse(200, { ok: true })).toEqual({ kind: 'success' });
    expect(parseVoteResponse(200, { ok: false })).toEqual({ kind: 'error', code: 'server_error' });
  });
  it('respeta los códigos conocidos', () => {
    expect(parseVoteResponse(409, { ok: false, error: 'already_voted' })).toEqual({
      kind: 'error',
      code: 'already_voted',
    });
    expect(parseVoteResponse(403, { ok: false, error: 'closed' })).toEqual({ kind: 'error', code: 'closed' });
  });
  it('un 409 sin cuerpo sigue siendo «ya votó»; lo desconocido es server_error', () => {
    expect(parseVoteResponse(409, null)).toEqual({ kind: 'error', code: 'already_voted' });
    expect(parseVoteResponse(502, 'Bad gateway')).toEqual({ kind: 'error', code: 'server_error' });
    expect(parseVoteResponse(400, { error: 'otro' })).toEqual({ kind: 'error', code: 'server_error' });
  });
});

describe('voteErrorMessage', () => {
  it('no ofrece reintentar cuando no tiene sentido', () => {
    expect(voteErrorMessage('already_voted').retry).toBe(false);
    expect(voteErrorMessage('closed').retry).toBe(false);
    expect(voteErrorMessage('network').retry).toBe(true);
  });
});

describe('navegadores internos', () => {
  it('detecta Instagram y Facebook, no Chrome ni Safari', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone) AppleWebKit Instagram 300.0')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14) [FBAN/FB4A;FBAV/450.0]')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537.36')).toBe(false);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1')).toBe(false);
  });
  it('arma el intent de Chrome con fallback', () => {
    expect(isAndroid('Mozilla/5.0 (Linux; Android 14)')).toBe(true);
    const url = chromeIntentUrl('https://clubdeportivotrochayruta.org/premio-de-oro-2026?utm_source=instagram');
    expect(url).toMatch(/^intent:\/\/clubdeportivotrochayruta\.org\/premio-de-oro-2026\?utm_source=instagram#Intent;/);
    expect(url).toContain('package=com.android.chrome');
  });
});

describe('utilidades', () => {
  it('clave de localStorage por votación', () => {
    expect(votedStorageKey('oro-2026')).toBe('trocha-premio-oro-2026-voted');
  });
  it('fecha en hora de Colombia', () => {
    expect(formatColombiaDateTime('2026-12-31T23:59:59-05:00')).toMatch(/31 de diciembre/);
  });
});

describe('premio.json', () => {
  it('cumple el schema y cada candidato tiene su imagen declarada', () => {
    const premio = premioSchema.parse(premioJson);
    expect(premio.candidates).toHaveLength(4);
  });
});

describe('splitAwardTitle', () => {
  it('parte el título oficial en sus cuatro piezas', () => {
    expect(splitAwardTitle('Premio Trocha y Ruta de Oro 2026')).toEqual({
      eyebrow: 'Premio',
      name: 'Trocha y Ruta',
      accent: 'de Oro',
      year: '2026',
    });
  });
  it('un título con otra forma va entero en name', () => {
    expect(splitAwardTitle('Gran premio del club')).toEqual({
      eyebrow: null,
      name: 'Gran premio del club',
      accent: null,
      year: null,
    });
  });
});

describe('textos derivados', () => {
  it('fecha corta en hora de Colombia', () => {
    // Medianoche del 17 en Bogotá es todavía 17, aunque en UTC sean las 05:00.
    expect(formatColombiaDate('2026-12-17T00:00:00-05:00')).toBe('17 de diciembre');
  });
  it('pluraliza las competencias', () => {
    expect(competitionsLabel(1)).toBe('1 competencia');
    expect(competitionsLabel(5)).toBe('5 competencias');
  });
  it('cada medalla tiene etiqueta textual', () => {
    expect(Object.keys(MEDAL_LABELS).sort()).toEqual(['bronce', 'destacado', 'oro', 'plata', 'puesto']);
  });
});

describe('readVotedFlag', () => {
  const names = ['Isabel Cristhina', 'Samuel'];
  it('sin valor no votó', () => {
    expect(readVotedFlag(null, names)).toEqual({ voted: false, name: null });
    expect(readVotedFlag('', names)).toEqual({ voted: false, name: null });
  });
  it('con un nombre conocido lo devuelve; con cualquier otro valor, voto sin nombre', () => {
    expect(readVotedFlag('Samuel', names)).toEqual({ voted: true, name: 'Samuel' });
    expect(readVotedFlag('1', names)).toEqual({ voted: true, name: null });
    expect(readVotedFlag('<b>x</b>', names)).toEqual({ voted: true, name: null });
  });
});

describe('initialPhase', () => {
  const base = { status: 'open' as const, voted: false, hasClientId: true, inApp: false };
  it('la ventana de fechas manda sobre todo lo demás', () => {
    expect(initialPhase({ ...base, status: 'closed', voted: true, inApp: true })).toBe('closed');
    expect(initialPhase({ ...base, status: 'upcoming', hasClientId: false })).toBe('upcoming');
  });
  it('luego el voto guardado, la configuración y el navegador interno', () => {
    expect(initialPhase({ ...base, voted: true, inApp: true })).toBe('voted');
    expect(initialPhase({ ...base, hasClientId: false, inApp: true })).toBe('unavailable');
    expect(initialPhase({ ...base, inApp: true })).toBe('in-app');
    expect(initialPhase(base)).toBe('open');
  });
});

describe('msUntilClose y formatCountdown', () => {
  it('cuenta lo que falta y nunca es negativo', () => {
    expect(msUntilClose(new Date(Date.parse(CLOSE) - 5000), CLOSE)).toBe(5000);
    expect(msUntilClose(new Date(Date.parse(CLOSE) + 5000), CLOSE)).toBe(0);
    expect(msUntilClose(new Date(), 'no-es-fecha')).toBe(0);
  });
  it('formatea m:ss redondeando hacia arriba', () => {
    expect(formatCountdown(59_001)).toBe('1:00');
    expect(formatCountdown(59_000)).toBe('0:59');
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(725_000)).toBe('12:05');
  });
});

describe('parseResultsResponse', () => {
  it('lee los conteos', () => {
    expect(
      parseResultsResponse(200, {
        ok: true,
        total: 3,
        results: [
          { candidate: 'a', votes: 2 },
          { candidate: 'b', votes: 1 },
        ],
      }),
    ).toEqual({ kind: 'ready', total: 3, tally: { a: 2, b: 1 } });
  });
  it('reconoce not_closed y rechaza formas raras', () => {
    expect(parseResultsResponse(403, { ok: false, error: 'not_closed' })).toEqual({ kind: 'not_closed' });
    expect(parseResultsResponse(500, { ok: false, error: 'server_error' })).toEqual({ kind: 'error' });
    expect(parseResultsResponse(200, { ok: true, results: [{ candidate: 'a', votes: -1 }] })).toEqual({ kind: 'error' });
    expect(parseResultsResponse(200, { ok: true, results: [{ candidate: 'a', votes: 1.5 }] })).toEqual({ kind: 'error' });
    expect(parseResultsResponse(200, null)).toEqual({ kind: 'error' });
  });
});

describe('rankResults', () => {
  const cs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  it('ordena, calcula porcentajes y comparte puestos en empate', () => {
    const r = rankResults({ a: 3, b: 5, c: 5, d: 0 }, cs);
    expect(r.total).toBe(13);
    expect(r.rows.map((x) => [x.candidate.id, x.position])).toEqual([
      ['b', 1],
      ['c', 1],
      ['a', 3],
      ['d', 4],
    ]);
    expect(r.winners.map((x) => x.candidate.id)).toEqual(['b', 'c']);
    expect(r.rows[0].percent).toBe(38.5);
  });
  it('sin votos no hay ganador', () => {
    const r = rankResults({}, cs);
    expect(r.total).toBe(0);
    expect(r.winners).toEqual([]);
    expect(r.rows.every((x) => x.percent === 0 && x.position === 1)).toBe(true);
  });
  it('ignora ids que no son candidatos', () => {
    expect(rankResults({ a: 1, intruso: 9 }, cs).total).toBe(1);
  });
});

describe('etiquetas de resultados', () => {
  it('formatea en es-CO', () => {
    expect(ordinal(2)).toBe('2.º');
    expect(votesLabel(1)).toBe('1 voto');
    expect(votesLabel(1234)).toBe('1.234 votos');
    expect(formatPercent(28.3)).toBe('28,3 %');
  });
});
