import type { Acceso, CambioArchivo, Evento } from './acceso';
import { aplicarCambios, diferencias, invertir, iguales, textoRuta, type Cambio } from './diferencias';
import { esProvisional, normalizarDoc, type Doc, type Pasada } from './pasada';
import type { IgPost } from '@/types/instagram';
import { pcEncendido } from './estudio';
import { mapLimit } from '@/lib/studioIndex';

/** Escribe lo ensayado por una `Pasada` y apunta cómo volver atrás. */

export type Reversa =
  | { t: 'carpeta'; id: string; nombre: string }
  | { t: 'archivo'; id: string; nombre: string; antes: CambioArchivo; despues: CambioArchivo }
  | { t: 'doc'; carpeta: string; nombre: string; cambios: Cambio[]; vacio: unknown }
  | { t: 'evento'; id: string; antes: Evento | null; despues: Omit<Evento, 'id'> | null }
  | { t: 'post'; id: string; antes: IgPost | null; despues: IgPost }
  | { t: 'video'; id: string; pedido: string; publicacion?: string };

interface Celda { dueDate?: string; eventId?: string }
interface Matriz { id: string; name?: string; productionGrid?: { rows?: { id: string; name?: string; cells?: Record<string, Celda> }[]; columns?: { id: string }[] } }
const matrices = (d: unknown) => ((d as { matrices?: Matriz[] } | null)?.matrices ?? []);
const celdas = (m?: Matriz) => (m?.productionGrid?.rows ?? []).flatMap(r => Object.entries(r.cells ?? {}).map(([col, celda]) => ({ clave: `${r.id}/${col}`, fila: r.name, celda })));
const conFechas = (m?: Matriz) => celdas(m).some(c => c.celda?.dueDate || c.celda?.eventId);

/** Lleva al calendario del estudio los cambios de fechas entre dos versiones de matrices.json. */
async function sincronizarCalendario(acceso: Acceso, antes: unknown, ahora: unknown, avisos: string[]) {
  const viejas = new Map(matrices(antes).map(m => [m.id, m]));
  for (const m of matrices(ahora)) {
    const v = viejas.get(m.id);
    viejas.delete(m.id);
    if (!m.productionGrid || iguales(v, m) || (!conFechas(m) && !conFechas(v))) continue;
    await acceso.sincronizarMatriz(m.name || 'Matriz', m.productionGrid, v?.productionGrid, v?.name || 'Matriz');
    const sin = celdas(m).find(c => c.celda?.dueDate && !c.celda.eventId);
    if (sin) avisos.push(`La fecha de «${sin.fila}» está guardada, pero el calendario no ha respondido: su evento se creará al volver a tocar esa matriz.`);
  }
  for (const v of viejas.values()) if (conFechas(v)) await acceso.sincronizarMatriz(v.name || 'Matriz', { rows: [], columns: [] }, v.productionGrid);
}

/** Hasta cinco a la vez. Si una falla, espera a las que están en marcha: nada se escribe después de volver atrás. */
async function todos<T>(cosas: T[], fn: (x: T) => Promise<void>) {
  const errores: unknown[] = [];
  await mapLimit(cosas, 5, async x => { if (errores.length) return; try { await fn(x); } catch (err) { errores.push(err); } });
  if (errores.length) throw errores[0];
}

/** `fallidos` = trabajos que el PC de casa ha contestado que no puede hacer. */
export interface Resultado { reversas: Reversa[]; respuestas: string[]; avisos: string[]; fallidos: number }
/** Falló al escribir. `reversas` = lo que no se pudo volver atrás (vacío = todo quedó como estaba). */
export class ErrorEscritura extends Error {
  constructor(message: string, readonly sinRevertir: string[]) { super(message); }
}

export async function ejecutar(p: Pasada, esperaPcMs = 14_000): Promise<Resultado> {
  const { acceso } = p;
  const reversas: Reversa[] = [];
  const avisos: string[] = [];
  const respuestas: string[] = [];
  const reales = new Map<string, string>();
  const real = <T>(v: T): T => {
    if (!reales.size) return v;
    let texto = JSON.stringify(v);
    if (texto === undefined) return v;
    for (const [tmp, id] of reales) texto = texto.split(tmp).join(id);
    return JSON.parse(texto) as T;
  };

  try {
    for (const e of p.efectos) {
      if (e.t !== 'carpeta') continue;
      const id = await acceso.crearCarpeta(e.nombre, real(e.padre));
      reales.set(e.tmp, id);
      reversas.push({ t: 'carpeta', id, nombre: e.nombre });
    }
    await todos(p.efectos.flatMap(e => (e.t === 'archivo' ? [e] : [])), async e => {
      const despues = real(e.despues);
      await acceso.cambiarArchivo(e.id, despues, e.padreActual);
      reversas.push({ t: 'archivo', id: e.id, nombre: e.nombre, antes: e.antes, despues });
    });
    await todos(p.cambiados(), async d => {
      const doc = real<Doc>({ carpeta: d.carpeta, nombre: d.nombre, id: d.id, antes: d.antes, ahora: d.ahora });
      if (d.nombre === 'matrices.json') await sincronizarCalendario(acceso, doc.antes, doc.ahora, avisos);
      const cambios = diferencias(doc.antes, doc.ahora);
      try {
        await acceso.guardarJson(doc.carpeta, doc.nombre, doc.id, doc.ahora);
      } catch (err) {
        if (d.nombre === 'matrices.json') await sincronizarCalendario(acceso, doc.ahora, sinEventosBorrados(doc.antes, doc.ahora), []).catch(() => {});
        throw err;
      }
      // En una carpeta recién creada no hace falta (deshacer se la lleva entera), salvo por los eventos de las matrices
      if (!esProvisional(d.carpeta) || d.nombre === 'matrices.json') reversas.push({ t: 'doc', carpeta: doc.carpeta, nombre: doc.nombre, cambios, vacio: doc.id ? null : doc.antes });
    });
    // En orden: un bloque puede cambiar dos veces la misma publicación
    for (const e of p.efectos) {
      if (e.t === 'evento') {
        const id = e.despues ? await acceso.guardarEvento({ ...real(e.despues), id: e.antes?.id }) : (await acceso.borrarEvento(e.antes!.id), e.antes!.id);
        reversas.push({ t: 'evento', id, antes: e.antes, despues: e.despues });
      } else if (e.t === 'post') {
        const post = real(e.despues);
        await acceso.guardarPublicacion(post);
        reversas.push({ t: 'post', id: post.id, antes: e.antes, despues: post });
      }
    }
  } catch (err) {
    console.error('[claude] falló al escribir, volviendo atrás:', err);
    const { fallos } = await revertir(reversas, acceso);
    throw new ErrorEscritura((err as Error).message, fallos);
  }

  // El estudio de vídeo va al final: lo hace el PC de casa y no siempre se puede deshacer
  let fallidos = 0;
  const videos = p.efectos.flatMap(e => (e.t === 'video' ? [e.trabajo] : []));
  for (const t of videos) {
    try {
      await acceso.encolar(real(t));
      reversas.push({ t: 'video', id: t.id, pedido: t.pedido, ...(t.tipo === 'instagram' && { publicacion: (t.publicacion as IgPost).id }) });
    } catch (err) {
      fallidos++;
      avisos.push(`No se pudo mandar al PC «${t.pedido}»: ${(err as Error).message}`);
    }
  }
  const encendido = videos.length > 0 && pcEncendido(await acceso.estudio().catch(() => null), acceso.ahora().getTime());
  const fin = Date.now() + esperaPcMs;
  for (const r of reversas) {
    if (r.t !== 'video') continue;
    const res = encendido ? await acceso.respuesta(r.id, Math.max(0, fin - Date.now())).catch(() => null) : null;
    if (!res) respuestas.push(`⏳ ${r.pedido}: ${encendido ? 'el PC lo está haciendo; mira ezy_estado en un momento' : 'en cola, se hará solo cuando el PC de casa esté encendido'}`);
    else if (res.ok) respuestas.push(`PC: ${res.texto}`);
    else { fallidos++; avisos.push(`El PC no ha podido ${r.pedido}: ${res.texto}`); }
  }
  return { reversas, respuestas, avisos, fallidos };
}

/** Las celdas cuyo evento ya no existe vuelven sin `eventId`, para que se cree uno nuevo. */
function sinEventosBorrados(destino: unknown, actual: unknown): unknown {
  const vivos = new Set(matrices(actual).flatMap(m => celdas(m).flatMap(c => c.celda?.eventId ?? [])));
  const copia = structuredClone(destino);
  for (const m of matrices(copia)) for (const { celda } of celdas(m)) if (celda?.eventId && !vivos.has(celda.eventId)) delete celda.eventId;
  return copia;
}

/** Deshace en orden inverso. Lo que haya cambiado después no se pisa: se cuenta en `fallos`. */
export async function revertir(reversas: Reversa[], acceso: Acceso): Promise<{ hechas: string[]; fallos: string[] }> {
  const hechas: string[] = [];
  const fallos: string[] = [];
  const creadas = new Set(reversas.flatMap(r => (r.t === 'carpeta' ? [r.id] : [])));
  for (const r of [...reversas].reverse()) {
    try {
      switch (r.t) {
        case 'carpeta': {
          const dentro = (await acceso.contenido(r.id)).filter(a => a.mime !== 'application/json' && !creadas.has(a.id));
          if (dentro.length) { fallos.push(`La carpeta «${r.nombre}» se queda: ya tiene archivos dentro (${dentro.slice(0, 3).map(a => a.nombre).join(', ')})`); break; }
          await acceso.cambiarArchivo(r.id, { papelera: true });
          hechas.push(`Carpeta «${r.nombre}» quitada (papelera)`);
          break;
        }
        case 'archivo': {
          const actual = await acceso.archivo(r.id);
          if (!actual) { fallos.push(`«${r.nombre}» ya no existe`); break; }
          const igual = (Object.keys(r.despues) as (keyof CambioArchivo)[]).every(k => (actual[k] ?? null) === (r.despues[k] ?? null));
          if (!igual) { fallos.push(`«${actual.nombre}» ha cambiado después: no lo toco`); break; }
          await acceso.cambiarArchivo(r.id, r.antes, actual.padre);
          hechas.push(`«${r.antes.nombre ?? r.nombre}» como estaba`);
          break;
        }
        case 'doc': {
          const { id, datos } = await acceso.leerJson(r.carpeta, r.nombre);
          const actual = normalizarDoc(r.nombre, datos, r.vacio);
          // Los eventos los lleva el calendario: `eventId` no cuenta como cambio de otra persona
          const { doc, conflictos } = aplicarCambios(actual, invertir(r.cambios));
          const reales = conflictos.filter(c => c.ruta.at(-1) !== 'eventId' && c.ruta.at(-1) !== 'updatedAt');
          fallos.push(...reales.map(c => `${NOMBRE_DOC[r.nombre] ?? r.nombre}: «${textoRuta(c.ruta)}» ha cambiado después, se queda como está`));
          if (conflictos.length < r.cambios.length) {
            const nuevo = r.nombre === 'matrices.json' ? sinEventosBorrados(doc, actual) : doc;
            if (r.nombre === 'matrices.json') await sincronizarCalendario(acceso, actual, nuevo, fallos);
            await acceso.guardarJson(r.carpeta, r.nombre, id, nuevo);
            hechas.push(`${NOMBRE_DOC[r.nombre] ?? r.nombre}: como estaba`);
          }
          break;
        }
        case 'evento': {
          if (!r.antes) { await acceso.borrarEvento(r.id); hechas.push(`Evento «${r.despues!.titulo}» quitado`); break; }
          const actual = await acceso.evento(r.id);
          if (r.despues && !actual) { fallos.push(`El evento «${r.antes.titulo}» ya no existe`); break; }
          await acceso.guardarEvento({ ...r.antes, id: actual ? r.antes.id : undefined });
          hechas.push(`Evento «${r.antes.titulo}» como estaba`);
          break;
        }
        case 'post': {
          const actual = await acceso.publicacion(r.id);
          if (!actual) { fallos.push('La publicación de Instagram ya no existe'); break; }
          if (actual.status === 'PUBLISHED' || actual.status === 'PROCESSING') { fallos.push('Esa publicación ya ha salido en Instagram: no se puede deshacer desde aquí'); break; }
          if (r.antes) await acceso.guardarPublicacion(r.antes); else await acceso.borrarPublicacion(r.id);
          hechas.push('Instagram como estaba');
          break;
        }
        case 'video': {
          if (await acceso.cancelarTrabajo(r.id)) { hechas.push(`Cancelado antes de que lo hiciera el PC: ${r.pedido}`); break; }
          const post = r.publicacion && await acceso.publicacion(r.publicacion);
          if (post && post.status !== 'PUBLISHED' && post.status !== 'PROCESSING') {
            await acceso.borrarPublicacion(post.id);
            // La copia del vídeo la subió el PC solo para esta publicación
            for (const m of post.media) if (await acceso.archivo(m.fileId)) await acceso.cambiarArchivo(m.fileId, { papelera: true });
            hechas.push('Publicación de Instagram quitada');
            break;
          }
          fallos.push(`El PC ya lo hizo: ${r.pedido}. Si hay que cambiarlo, pídelo con otra acción`);
        }
      }
    } catch (err) {
      fallos.push(`No se pudo deshacer una parte (${r.t}): ${(err as Error).message}`);
    }
  }
  return { hechas, fallos };
}

const NOMBRE_DOC: Record<string, string> = {
  'matrices.json': 'Matrices', 'artist_config.json': 'Ficha del artista', 'ezy_artists_db.json': 'Lista de artistas', 'project_config.json': 'Ficha del proyecto',
  'ezy-config.json': 'Campañas', 'portal_config.json': 'Portal', 'portal_feedback.json': 'Mensajes del portal', 'beat_library.json': 'Envíos de beats',
  'payments_db.json': 'Pagos', 'release_config.json': 'Preview', 'tasks.json': 'Sesiones del proyecto',
};
