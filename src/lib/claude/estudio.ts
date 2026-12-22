import { getDriveService, readJsonFile } from '@/lib/drive';
import { systemFolder } from '@/lib/systemFolder';
import { norm } from './lenguaje';

/**
 * Puente con el estudio de vídeo (la carpeta «Edcion Videos» del PC de casa).
 *
 * El programa scripts/estudio-puente.mjs sube a 00_SISTEMA/estudio-video una «foto» del estudio
 * (vídeos, fichas, notas, entregas) cada vez que cambia algo, así que se puede leer con el PC
 * apagado. Al revés, aquí se dejan trabajos en cola que el PC ejecuta en cuanto está encendido.
 */

export type EstadoVideo = 'sin_empezar' | 'en_edicion' | 'para_revisar' | 'definitivo' | 'subido';
export const ESTADO_VIDEO: Record<EstadoVideo, string> = {
  para_revisar: 'para revisar', en_edicion: 'en edición', sin_empezar: 'sin empezar', definitivo: 'definitivo, sin subir', subido: 'subido',
};

export interface VideoEstudio {
  /** Ruta de su carpeta dentro del estudio */
  ruta: string;
  nombre: string;
  marca?: string;
  formato?: string;
  estado: EstadoVideo;
  /** Número de la última entrega */
  version?: number;
  versiones: number[];
  inicio?: string;
  archivado?: string;
  rehecho?: boolean;
  /** Cambios pedidos que aún no se han hecho */
  pedidos: string[];
  /** Solo en «sin empezar»: archivos que hay ya en la carpeta */
  grabado?: number;
  /** Vídeo final (definitivos) o última entrega */
  video?: { ruta: string; segundos: number; ancho: number; alto: number; bytes: number };
}
export interface FotoEstudio {
  v: 1;
  /** Cuándo se hizo la foto */
  hecha: string;
  videos: VideoEstudio[];
  /** Textos del estudio por ruta: reglas, skills, fichas, notas, resúmenes de entregas */
  documentos: Record<string, string>;
  /** Último latido del PC (ms) */
  latido: number;
}

export type Trabajo = { id: string; pedido: string } & (
  | { tipo: 'preparar'; nombre: string; marca: string; formato: string; ficha: Record<string, string>; notas?: string }
  | { tipo: 'ficha'; ruta: string; ficha: Record<string, string> }
  | { tipo: 'cambios'; ruta: string; cambios: string[]; version?: number }
  | { tipo: 'nota'; ruta: string; texto: string }
  | { tipo: 'definitivo'; ruta: string; version: number }
  | { tipo: 'enlace'; ruta: string; video: string; nombre: string }
  | { tipo: 'instagram'; ruta: string; video: string; publicacion: unknown }
);

const CARPETA = ['estudio-video'];
const FOTO = 'estudio.json';
const ENCENDIDO_MS = 150_000;
const LIST = { supportsAllDrives: true, includeItemsFromAllDrives: true };

export const pcEncendido = (foto: FotoEstudio | null, ahora = Date.now()) => !!foto && ahora - foto.latido < ENCENDIDO_MS;

/** Lista de etiquetas de una FICHA: «- Tramo: […]» → «Tramo». */
export const camposFicha = (ficha: string) =>
  ficha.split(/\r?\n/).flatMap(l => { const m = /^\s*-\s+(.+?)\s*:(\s|$)/.exec(l); return m ? [m[1]] : []; });

/** Etiqueta de la ficha a la que se refiere un nombre: igual, o la única que empieza por o contiene ese texto. */
export function campoFicha(ficha: string, nombre: string): string | null {
  const campos = camposFicha(ficha);
  const q = norm(nombre);
  for (const prueba of [(c: string) => norm(c) === q, (c: string) => norm(c.replace(/\(.*?\)/g, '')) === q, (c: string) => norm(c).startsWith(q), (c: string) => norm(c).includes(q)]) {
    const hay = campos.filter(prueba);
    if (hay.length === 1) return hay[0];
  }
  return null;
}

export const plantilla = (foto: FotoEstudio, formato: string) => foto.documentos[`.claude/skills/${norm(formato)}/FICHA.md`];
export const formatos = (foto: FotoEstudio) => Object.keys(foto.documentos).flatMap(r => /^\.claude\/skills\/([^/]+)\/FICHA\.md$/.exec(r)?.[1] ?? []);
export const fichaDe = (foto: FotoEstudio, v: VideoEstudio) => foto.documentos[`${v.ruta}/trabajo/FICHA.md`] ?? foto.documentos[`${v.ruta}/FICHA.md`];

let cache: { id: string; modificado: string; foto: FotoEstudio } | null = null;

export async function leerEstudio(): Promise<FotoEstudio | null> {
  const carpeta = await systemFolder(CARPETA, false);
  if (!carpeta) return null;
  const f = (await getDriveService().files.list({
    q: `'${carpeta}' in parents and name='${FOTO}' and trashed=false`,
    fields: 'files(id, properties)', pageSize: 1, ...LIST,
  })).data.files?.[0];
  if (!f?.id) return null;
  const modificado = f.properties?.hecha || '';
  if (!cache || cache.id !== f.id || cache.modificado !== modificado || !modificado) {
    cache = { id: f.id, modificado, foto: await readJsonFile<FotoEstudio>(f.id) };
  }
  return { ...cache.foto, latido: Number(f.properties?.at || 0) };
}

const trabajos = new Map<string, string>();

export async function encolarTrabajo(t: Trabajo): Promise<void> {
  const carpeta = await systemFolder(CARPETA, true);
  const drive = getDriveService();
  // Al repetir un bloque que falló, el encargo fallido se retira: si no, se podría leer su respuesta vieja
  const viejos = (await drive.files.list({ q: `'${carpeta}' in parents and name='trabajo-${t.id}.json' and trashed=false`, fields: 'files(id)', ...LIST })).data.files || [];
  await Promise.all(viejos.map(f => drive.files.update({ fileId: f.id!, requestBody: { trashed: true }, supportsAllDrives: true })));
  const { data } = await drive.files.create({
    requestBody: { name: `trabajo-${t.id}.json`, parents: [carpeta!], mimeType: 'application/json', properties: { state: 'pending' } },
    media: { mimeType: 'application/json', body: JSON.stringify(t) },
    fields: 'id', supportsAllDrives: true,
  });
  trabajos.set(t.id, data.id!);
}

async function buscarTrabajo(id: string): Promise<{ id: string; estado?: string } | null> {
  const drive = getDriveService();
  const conocido = trabajos.get(id);
  if (conocido) {
    const { data } = await drive.files.get({ fileId: conocido, fields: 'id, properties, trashed', supportsAllDrives: true });
    return data.trashed ? null : { id: conocido, estado: data.properties?.state };
  }
  const carpeta = await systemFolder(CARPETA, false);
  if (!carpeta) return null;
  const f = (await drive.files.list({ q: `'${carpeta}' in parents and name='trabajo-${id}.json' and trashed=false`, fields: 'files(id, properties)', orderBy: 'createdTime desc', pageSize: 1, ...LIST })).data.files?.[0];
  return f?.id ? { id: f.id, estado: f.properties?.state } : null;
}

export async function esperarTrabajo(id: string, esperaMs: number): Promise<{ ok: boolean; texto: string } | null> {
  const fin = Date.now() + esperaMs;
  for (;;) {
    const t = await buscarTrabajo(id);
    if (!t) return { ok: false, texto: 'El trabajo ya no está en la cola.' };
    if (t.estado === 'done' || t.estado === 'error') {
      const { respuesta } = await readJsonFile<{ respuesta?: string }>(t.id);
      return { ok: t.estado === 'done', texto: respuesta || (t.estado === 'done' ? 'Hecho' : 'Falló en el PC') };
    }
    if (Date.now() + 1500 > fin) return null;
    await new Promise(r => setTimeout(r, 1500));
  }
}

export async function cancelarTrabajo(id: string): Promise<boolean> {
  const t = await buscarTrabajo(id);
  if (!t || t.estado !== 'pending') return false;
  const { data } = await getDriveService().files.update({ fileId: t.id, requestBody: { trashed: true }, fields: 'properties', supportsAllDrives: true });
  return data.properties?.state === 'pending'; // si no, el PC se ha adelantado
}

/** Trabajos que el PC no ha hecho todavía o que han fallado, los más recientes primero. */
export async function trabajosAbiertos(): Promise<{ pedido: string; estado: string; creado: string; respuesta?: string }[]> {
  const carpeta = await systemFolder(CARPETA, false);
  if (!carpeta) return [];
  const { data } = await getDriveService().files.list({
    q: `'${carpeta}' in parents and name contains 'trabajo-' and trashed=false and (properties has { key='state' and value='pending' } or properties has { key='state' and value='error' } or properties has { key='state' and value='running' })`,
    fields: 'files(id, createdTime, properties)', orderBy: 'createdTime desc', pageSize: 20, ...LIST,
  });
  // Los fallos se cuentan dos días; lo pendiente, hasta que se haga
  const vivos = (data.files || []).filter(f => f.properties?.state !== 'error' || Date.now() - Date.parse(f.createdTime || '') < 2 * 86_400_000);
  return Promise.all(vivos.map(async f => {
    const t = await readJsonFile<{ pedido: string; respuesta?: string }>(f.id!);
    return { pedido: t.pedido, estado: f.properties?.state || '', creado: f.createdTime || '', respuesta: t.respuesta };
  }));
}
