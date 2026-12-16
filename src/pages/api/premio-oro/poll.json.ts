/**
 * `/api/premio-oro/poll.json` — lo que el endpoint PHP necesita saber de la
 * votación del Premio de Oro: id, ventana de fechas y lista cerrada de
 * candidatos. Se genera en el build desde `src/data/premio-oro-2026/premio.json`
 * y queda junto a `vote.php` en `dist/api/premio-oro/`, así el JSON es la única
 * fuente de verdad y el PHP no se edita al cambiar fechas o candidatos.
 */
import type { APIRoute } from 'astro';
import { premioSchema } from '@lib/schemas';
import premioJson from '../../../data/premio-oro-2026/premio.json';

export const GET: APIRoute = () => {
  const premio = premioSchema.parse(premioJson);
  const body = {
    pollId: premio.pollId,
    opensAt: premio.opensAt,
    closesAt: premio.closesAt,
    candidates: premio.candidates.map((c) => c.id),
  };
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
