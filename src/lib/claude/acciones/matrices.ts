import { randomUUID } from 'node:crypto';
import type { FolderInfo } from '@/lib/studioIndex';
import { isTrackable, matrixProgress } from '@/lib/matrixStats';
import type { GridCell, ProductionGrid } from '@/types';
import { ESTADOS_CELDA, ESTADOS_MATRIZ, fechaES, isoAMadrid, norm, TIPOS_FASE, cuantos } from '../lenguaje';
import { elegir, falla, type Pasada } from '../pasada';
import { corto, enumerar, idCorto, lista, poner, txt, type Hacer } from './tipos';

export interface Matriz { id: string; name: string; projectId?: string | null; productionGrid: ProductionGrid; forceStatus?: 'active' | 'completed'; createdAt?: string }
interface DocMatrices { matrices: Matriz[] }
interface Donde { m: Matriz; artista: FolderInfo }

const VACIO: DocMatrices = { matrices: [] };
const etiqueta = (d: Donde) => `${d.m.name} (${d.artista.name}${matrixProgress(d.m).completed ? ', completada' : ''})`;
const rejilla = (m: Matriz) => (m.productionGrid ??= { columns: [], rows: [], mode: 'simple' });
export const nombreEstado = (s?: string) => (Object.entries(ESTADOS_CELDA).find(([, v]) => v === s)?.[0] ?? 'pendiente').replace('_', ' ');

async function todas(p: Pasada, artista?: unknown): Promise<Donde[]> {
  const de = artista ? [p.artista(artista)] : (await p.acceso.carpetasCon('matrices.json')).flatMap(id => p.artistas().find(x => x.id === id) ?? []);
  const nuevos = artista ? [] : [...p.docs.values()].filter(d => d.nombre === 'matrices.json').flatMap(d => p.carpetas.get(d.carpeta) ?? []);
  const unicos = [...new Map([...de, ...nuevos].map(a => [a.id, a])).values()];
  return (await Promise.all(unicos.map(async a => (await p.doc<DocMatrices>(a.id, 'matrices.json', VACIO)).matrices.map(m => ({ m, artista: a }))))).flat();
}

/** Por nombre o id; si hay una activa y otra completada que se llaman igual, la activa. */
async function buscar(p: Pasada, ref: unknown, artista?: unknown): Promise<Donde> {
  const hay = await todas(p, artista);
  const iguales = hay.filter(d => norm(d.m.name) === norm(ref));
  if (iguales.length > 1) {
    const vivas = iguales.filter(d => !matrixProgress(d.m).completed);
    if (vivas.length === 1) return vivas[0];
  }
  return elegir('matriz', String(ref), hay, d => d.m.name, d => d.m.id, etiqueta);
}

const fila = (d: Donde, ref: string) => elegir(`canción en «${d.m.name}»`, ref, rejilla(d.m).rows, r => r.name, r => r.id);
const fase = (d: Donde, ref: string) => elegir(`fase en «${d.m.name}»`, ref, rejilla(d.m).columns, c => c.name, c => c.id);

/** Matriz a la que se refiere una acción: la que dice, o la única que tiene esa canción. */
async function situar(p: Pasada, a: Record<string, unknown>, canciones: string[]): Promise<Donde> {
  if (a.matriz) return buscar(p, a.matriz, a.artista);
  const hay = await todas(p, a.artista);
  if (canciones.some(c => norm(c) === 'todas')) {
    if (hay.length === 1) return hay[0];
    falla('con «todas» hay que decir la «matriz»');
  }
  const tiene = (d: Donde, exacto: boolean) => canciones.every(c => rejilla(d.m).rows.some(r => (exacto ? norm(r.name) === norm(c) || r.id === c : ` ${norm(r.name)}`.includes(` ${norm(c)}`))));
  for (const grupo of [hay.filter(d => !matrixProgress(d.m).completed), hay]) {
    for (const exacto of [true, false]) {
      const con = grupo.filter(d => tiene(d, exacto));
      if (con.length === 1) return con[0];
      if (con.length > 1) falla(`${enumerar(canciones.map(c => `«${c}»`))} está en varias matrices: ${enumerar(con.map(etiqueta))}. Di la «matriz»`);
    }
  }
  return falla(`ninguna matriz tiene ${enumerar(canciones.map(c => `«${c}»`))}. Matrices: ${enumerar(hay.map(etiqueta), 12)}`);
}
const progreso = (m: Matriz) => `va al ${matrixProgress(m).percent} %`;
const celda = (r: ProductionGrid['rows'][number], col: string): GridCell => (r.cells ??= {})[col] ??= { status: 'todo' };

const crear: Hacer = async (p, a) => {
  const artista = p.artista(a.artista);
  const doc = await p.doc<DocMatrices>(artista.id, 'matrices.json', VACIO);
  const ya = doc.matrices.find(m => norm(m.name) === norm(a.nombre) && !matrixProgress(m).completed);
  if (ya) falla(`${artista.name} ya tiene la matriz «${ya.name}»; usa matriz.editar`);
  let columns: ProductionGrid['columns'];
  let canciones = lista(a.canciones);
  if (a.copiar_de) {
    const origen = rejilla((await buscar(p, a.copiar_de)).m);
    columns = origen.columns.map(c => ({ ...c, id: idCorto() }));
    if (!a.canciones) canciones = origen.rows.map(r => r.name);
  } else columns = (a.fases ? lista(a.fases) : ['Archivos', 'Mix', 'Master']).map(name => ({ id: idCorto(), name, type: 'status' }));
  if (a.copiar_de && a.fases) falla('elige «copiar_de» o «fases», no los dos');
  const rows = canciones.map(name => ({ id: idCorto(), name, cells: Object.fromEntries(columns.map(c => [c.id, { status: 'todo' as const }])) }));
  doc.matrices.push({
    id: randomUUID(), name: txt(a.nombre)!, projectId: a.proyecto ? p.proyecto(a.proyecto, artista.id).proyecto.id : null,
    productionGrid: { columns, rows, mode: 'simple' }, forceStatus: 'active', createdAt: p.iso,
  });
  return `Matriz nueva «${a.nombre}» (${artista.name}): ${cuantos(rows.length, 'canción', 'canciones')} × ${columns.map(c => c.name).join(', ')}`;
};

const editar: Hacer = async (p, a) => {
  const d = await buscar(p, a.matriz, a.artista);
  const g = rejilla(d.m);
  const hecho: string[] = [];
  const viejo = d.m.name;
  if (a.nombre && a.nombre !== viejo) { d.m.name = txt(a.nombre)!; hecho.push(`ahora se llama «${a.nombre}»`); }
  if (a.estado) {
    poner(d.m, 'forceStatus', ESTADOS_MATRIZ[a.estado as keyof typeof ESTADOS_MATRIZ]);
    hecho.push(a.estado === 'automatico' ? 'estado automático' : `marcada como ${a.estado}`);
  }
  if (a.proyecto !== undefined) {
    d.m.projectId = a.proyecto === null ? null : p.proyecto(a.proyecto, d.artista.id).proyecto.id;
    hecho.push(a.proyecto === null ? 'sin proyecto' : `enlazada a ${a.proyecto}`);
  }
  for (const nombre of lista(a.quitar_fases)) {
    const c = fase(d, nombre);
    g.columns = g.columns.filter(x => x.id !== c.id);
    for (const r of g.rows) if (r.cells) delete r.cells[c.id];
    hecho.push(`fuera la fase ${c.name}`);
  }
  for (const nombre of lista(a.quitar_canciones)) {
    const r = fila(d, nombre);
    g.rows = g.rows.filter(x => x.id !== r.id);
    hecho.push(`fuera ${r.name}`);
  }
  for (const name of lista(a.añadir_fases)) {
    if (g.columns.some(c => norm(c.name) === norm(name))) falla(`ya hay una fase «${name}»`);
    const id = idCorto();
    g.columns.push({ id, name, type: TIPOS_FASE[(a.tipo_fase ?? 'estado') as keyof typeof TIPOS_FASE] });
    for (const r of g.rows) celda(r, id);
    hecho.push(`fase nueva ${name}`);
  }
  for (const name of lista(a.añadir_canciones)) {
    if (g.rows.some(r => norm(r.name) === norm(name))) falla(`ya hay una canción «${name}»`);
    g.rows.push({ id: idCorto(), name, cells: Object.fromEntries(g.columns.map(c => [c.id, { status: 'todo' as const }])) });
    hecho.push(`canción nueva ${name}`);
  }
  if (!hecho.length) falla('no has dicho qué cambiar');
  return `Matriz «${viejo}» (${d.artista.name}): ${hecho.join(', ')}`;
};

const marcar: Hacer = async (p, a) => {
  if (a.estado === undefined && a.fecha === undefined && a.nota === undefined) falla('di al menos «estado», «fecha» o «nota»');
  const canciones = lista(a.canciones), fases = lista(a.fases);
  const d = await situar(p, a, canciones);
  const g = rejilla(d.m);
  const filas = canciones.some(c => norm(c) === 'todas') ? g.rows : canciones.map(c => fila(d, c));
  const cols = fases.some(c => norm(c) === 'todas') ? g.columns.filter(c => isTrackable(c)) : fases.map(c => fase(d, c));
  if (!filas.length || !cols.length) falla(`la matriz «${d.m.name}» está vacía`);
  const mala = a.estado ? cols.find(c => !isTrackable(c)) : undefined;
  if (mala) falla(`la fase «${mala.name}» no lleva estado; si es una lista usa matriz.checklist`);
  let antes: string | undefined;
  for (const r of filas) for (const c of cols) {
    const x = celda(r, c.id);
    antes ??= nombreEstado(x.status);
    if (a.estado) x.status = ESTADOS_CELDA[a.estado as keyof typeof ESTADOS_CELDA];
    poner(x, 'dueDate', a.fecha);
    poner(x, 'notes', a.nota);
  }
  if (typeof a.fecha === 'string' && a.fecha < isoAMadrid(p.iso).slice(0, 10)) p.aviso(`La fecha ${fechaES(a.fecha)} ya ha pasado.`);
  const una = filas.length * cols.length === 1;
  const que = [
    a.estado && `${txt(a.estado)!.replace('_', ' ')}${una ? ` (antes ${antes})` : ''}`,
    a.fecha === null ? 'sin fecha' : a.fecha && `para el ${fechaES(txt(a.fecha)!)}`,
    a.nota === null ? 'sin nota' : a.nota && `nota «${corto(txt(a.nota)!)}»`,
  ].filter(Boolean).join(', ');
  return `${d.m.name} (${d.artista.name}): ${enumerar(filas.map(r => r.name))} · ${enumerar(cols.map(c => c.name))} → ${que}${a.estado ? `; ${progreso(d.m)}` : ''}`;
};

const renombrar: Hacer = async (p, a) => {
  if (!!a.cancion === !!a.fase) falla('di «cancion» o «fase» (una de las dos)');
  if (a.fase && !a.matriz) falla('para renombrar una fase hay que decir la «matriz»');
  const d = await situar(p, a, a.cancion ? [txt(a.cancion)!] : []);
  const x = a.cancion ? fila(d, txt(a.cancion)!) : fase(d, txt(a.fase)!);
  const viejo = x.name;
  x.name = txt(a.a)!;
  return `${d.m.name} (${d.artista.name}): «${viejo}» ahora es «${a.a}»`;
};

const comentar: Hacer = async (p, a) => {
  const d = await situar(p, a, [txt(a.cancion)!]);
  const r = fila(d, txt(a.cancion)!);
  // Mismo sitio que el botón de notas de la fila
  const c = celda(r, '_comments');
  c.textValue = [c.textValue?.trim(), txt(a.texto)].filter(Boolean).join('\n');
  return `Nota en ${r.name} (${d.m.name}, ${d.artista.name}): «${corto(txt(a.texto)!, 90)}»`;
};

const checklist: Hacer = async (p, a) => {
  const d = await situar(p, a, [txt(a.cancion)!]);
  const r = fila(d, txt(a.cancion)!);
  const col = fase(d, txt(a.fase)!);
  if (col.type !== 'checklist') falla(`la fase «${col.name}» no es de tipo lista. Listas de esa matriz: ${enumerar(rejilla(d.m).columns.filter(c => c.type === 'checklist').map(c => c.name)) || 'ninguna'}. Para apuntar algo ahí usa matriz.comentar o la «nota» de matriz.marcar`);
  const c = celda(r, col.id);
  c.checklist ??= [];
  const cual = (t: string) => elegir('punto de la lista', t, c.checklist!, x => x.text, x => x.id);
  for (const t of lista(a.quitar)) { const x = cual(t); c.checklist = c.checklist.filter(y => y !== x); }
  for (const t of lista(a.hechos)) cual(t).done = true;
  for (const text of lista(a.añadir)) c.checklist.push({ id: idCorto(), text, done: false, ...(a.fecha ? { dueDate: txt(a.fecha) } : {}) });
  const n = lista(a.quitar).length + lista(a.hechos).length + lista(a.añadir).length;
  if (!n) falla('di «añadir», «hechos» o «quitar»');
  return `${r.name} · ${col.name} (${d.m.name}): lista con ${c.checklist.filter(x => x.done).length} de ${c.checklist.length} hechos`;
};

const eliminar: Hacer = async (p, a) => {
  const d = await buscar(p, a.matriz, a.artista);
  const doc = await p.doc<DocMatrices>(d.artista.id, 'matrices.json', VACIO);
  doc.matrices = doc.matrices.filter(m => m.id !== d.m.id);
  return `ELIMINAR la matriz «${d.m.name}» (${d.artista.name}, ${cuantos(rejilla(d.m).rows.length, 'canción', 'canciones')}, ${matrixProgress(d.m).percent} %)`;
};

export const matrices: Record<string, Hacer> = {
  'matriz.crear': crear, 'matriz.editar': editar, 'matriz.marcar': marcar, 'matriz.renombrar': renombrar,
  'matriz.comentar': comentar, 'matriz.checklist': checklist, 'matriz.eliminar': eliminar,
};
