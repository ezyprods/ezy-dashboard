import { createHash, createHmac } from 'node:crypto';
import type { Acceso } from './acceso';
import { artistas } from './acciones/artistas';
import { archivos } from './acciones/archivos';
import { matrices } from './acciones/matrices';
import { portal } from './acciones/portal';
import { publicar } from './acciones/publicar';
import type { Hacer } from './acciones/tipos';
import { ejecutar, ErrorEscritura, revertir } from './ejecutar';
import type { Historial, Registro } from './historial';
import { CATALOGO, leerBloque, type Bloque } from './lenguaje';
import { ErrorAccion, Pasada } from './pasada';

/**
 * Motor de bloques: leer → ensayar → (confirmar) → escribir → apuntar. Lo usan igual el conector
 * de Claude y la página «Claude» de la plataforma.
 */

export const ACCIONES: Record<string, Hacer> = { ...artistas, ...matrices, ...portal, ...archivos, ...publicar };

export interface Entorno { acceso: Acceso; historial: Historial; secreto: string }
export type Origen = Registro['origen'];

export type Respuesta =
  | { estado: 'error'; error: string }
  | { estado: 'ensayo'; bloque: Bloque; lineas: string[]; avisos: string[]; sensibles: string[]; sinDeshacer: string[]; codigo: string }
  | { estado: 'confirmar'; bloque: Bloque; lineas: string[]; avisos: string[]; sensibles: string[]; sinDeshacer: string[]; codigo: string }
  | { estado: 'hecho'; id: string; lineas: string[]; avisos: string[]; repetido?: string; parcial?: boolean };

/** Un bloque cada vez dentro de esta función: dos a la vez podrían pisarse el mismo archivo. */
let cola: Promise<unknown> = Promise.resolve();
const enCola = <T>(fn: () => Promise<T>): Promise<T> => {
  const turno = cola.then(fn, fn);
  cola = turno.catch(() => {});
  return turno;
};

const huellaDe = (b: Bloque) => createHash('sha256').update(JSON.stringify(b.acciones)).digest('hex').slice(0, 24);
/** Un corte de la función deja el registro «en curso»; pasado esto (más que su maxDuration) ya no puede seguir viva. */
const CORTE_MS = 130_000;

async function ensayar(b: Bloque, e: Entorno): Promise<{ p: Pasada; error?: string }> {
  const p = await Pasada.abrir(e.acceso, b.id);
  const errores: string[] = [];
  for (const [i, a] of b.acciones.entries()) {
    try { p.lineas.push(await ACCIONES[a.accion](p, a)); }
    catch (err) {
      if (!(err instanceof ErrorAccion)) throw err;
      errores.push(`Acción ${i + 1} (${a.accion}): ${err.message}.`);
    }
  }
  return { p, error: errores.length ? errores.join('\n') : undefined };
}

export async function aplicar(entrada: unknown, e: Entorno, op: { origen: Origen; codigo?: string; soloEnsayo?: boolean }): Promise<Respuesta> {
  const leido = leerBloque(entrada);
  if ('error' in leido) return { estado: 'error', error: leido.error };
  const { bloque } = leido;
  return enCola(async () => {
    const huella = huellaDe(bloque);
    // El ensayo solo lee, así que va a la vez que la consulta del historial
    const ensayo = ensayar(bloque, e);
    ensayo.catch(() => {}); // si el bloque ya estaba hecho, no importa cómo acabe
    const previo = await e.historial.buscar(bloque.id);
    if (previo && previo.estado !== 'fallido') {
      if (previo.huella !== huella) return { estado: 'error', error: `El id «${bloque.id}» ya se usó para otra cosa («${previo.resumen}»). Pon un id nuevo.` };
      if (previo.estado === 'hecho') return { estado: 'hecho', id: bloque.id, lineas: previo.lineas, avisos: previo.avisos, repetido: previo.fecha };
      if (previo.estado === 'deshecho') return { estado: 'error', error: `El bloque «${bloque.id}» se aplicó y luego se deshizo. Para volver a hacerlo, usa un id nuevo.` };
      if (e.acceso.ahora().getTime() - Date.parse(previo.fecha) < CORTE_MS) return { estado: 'error', error: 'Ese bloque se está aplicando ahora mismo: espera unos segundos y mira ezy_estado.' };
      return { estado: 'error', error: `Ese bloque se quedó a medias por un corte. Comprueba con ezy_ver qué llegó a hacerse y manda solo lo que falte, con un id nuevo. Iba a hacer:\n${previo.lineas.join('\n')}` };
    }

    const { p, error } = await ensayo;
    if (error) return { estado: 'error', error: `No se ha tocado nada.\n${error}` };
    const { lineas, avisos } = p;
    const sensibles = [...new Set(bloque.acciones.flatMap(a => CATALOGO[a.accion].sensible ?? []))];
    const sinDeshacer = [...new Set(bloque.acciones.flatMap(a => (CATALOGO[a.accion].sinDeshacer ? [a.accion] : [])))];
    // Atado a lo que se ha enseñado: si algo cambia entre medias, el código ya no vale
    const codigo = createHmac('sha256', e.secreto).update(`claude-confirmar:${bloque.id}:${huella}:${lineas.join('|')}`).digest('hex').slice(0, 6).toUpperCase();
    const vista = { bloque, lineas, avisos, sensibles, sinDeshacer, codigo };
    if (bloque.prueba || op.soloEnsayo) return { estado: 'ensayo', ...vista };
    // Con código (la web lo manda siempre) tiene que ser el de lo que se acaba de enseñar
    if ((sensibles.length || op.codigo) && op.codigo?.trim().toUpperCase() !== codigo) return { estado: 'confirmar', ...vista };

    const registro: Registro = {
      id: bloque.id, fecha: p.iso, origen: op.origen, estado: 'en_curso', resumen: bloque.resumen || lineas[0], huella, bloque, lineas, avisos, reversas: [],
    };
    if (!(await e.historial.abrir(registro))) return { estado: 'error', error: 'Ese bloque ha llegado dos veces a la vez y se está aplicando una: mira ezy_estado en unos segundos.' };
    let parcial = false;
    try {
      const r = await ejecutar(p);
      parcial = r.fallidos > 0;
      // Si el bloque era solo para el PC y no ha hecho nada, no está hecho: se puede repetir
      if (parcial && r.fallidos === p.efectos.length && !p.cambiados().length) {
        registro.estado = 'fallido';
        registro.error = r.avisos.join(' ');
        await e.historial.guardar(registro).catch(() => {});
        return { estado: 'error', error: `No se ha hecho. ${registro.error}` };
      }
      registro.estado = 'hecho';
      registro.lineas = [...lineas, ...r.respuestas];
      registro.avisos = [...avisos, ...r.avisos];
      registro.reversas = r.reversas;
    } catch (err) {
      const sin = err instanceof ErrorEscritura ? err.sinRevertir : [];
      registro.estado = 'fallido';
      registro.error = (err as Error).message;
      await e.historial.guardar(registro).catch(() => {});
      return { estado: 'error', error: `Google ha fallado al guardar (${registro.error}). ${sin.length ? `Se ha vuelto atrás salvo: ${sin.join('; ')}.` : 'Se ha vuelto atrás: todo está como antes.'} Se puede repetir el mismo bloque.` };
    }
    try { await e.historial.guardar(registro); }
    catch (err) {
      console.error('[claude] no se pudo guardar el historial', err);
      registro.avisos.push('Está hecho, pero no se ha podido guardar en el historial: este bloque no se podrá deshacer solo.');
    }
    return { estado: 'hecho', id: bloque.id, lineas: registro.lineas, avisos: registro.avisos, parcial };
  });
}

export async function deshacer(id: string, e: Entorno): Promise<{ ok: boolean; texto: string }> {
  return enCola(async () => {
    const r = await e.historial.buscar(id.trim());
    if (!r) return { ok: false, texto: `No hay ningún bloque «${id}» en el historial.` };
    if (r.estado !== 'hecho') return { ok: false, texto: r.estado === 'deshecho' ? 'Ese bloque ya estaba deshecho.' : 'Ese bloque no llegó a aplicarse: no hay nada que deshacer.' };
    const { hechas, fallos } = await revertir(r.reversas, e.acceso);
    if (!hechas.length) return { ok: false, texto: `No se ha podido deshacer nada:\n${fallos.join('\n') || 'el bloque no dejó cambios'}` };
    r.estado = 'deshecho';
    r.deshecho = { fecha: e.acceso.ahora().toISOString(), hechas, fallos };
    await e.historial.guardar(r);
    return { ok: true, texto: [`Deshecho: ${r.resumen}`, ...hechas.map(h => `✓ ${h}`), ...fallos.map(f => `⚠ ${f}`)].join('\n') };
  });
}
