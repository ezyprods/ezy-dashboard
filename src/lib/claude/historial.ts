import { escapeDriveQuery, getDriveService, readJsonFile } from '@/lib/drive';
import { systemFolder } from '@/lib/systemFolder';
import type { Bloque } from './lenguaje';
import type { Reversa } from './ejecutar';

/**
 * Historial de lo que Claude ha hecho en la plataforma: un archivo por bloque en
 * 00_SISTEMA/claude/historial (carpeta sin compartir). Sirve para no repetir un bloque, para
 * deshacerlo y para que Claude y Pablo vean qué se tocó. El estado va en las propiedades del
 * archivo, así que la lista se saca con una sola petición.
 */

export type EstadoBloque = 'en_curso' | 'hecho' | 'fallido' | 'deshecho';
export interface Registro {
  id: string;
  fecha: string;
  origen: 'conector' | 'web';
  estado: EstadoBloque;
  resumen: string;
  huella: string;
  bloque: Bloque;
  lineas: string[];
  avisos: string[];
  reversas: Reversa[];
  error?: string;
  deshecho?: { fecha: string; hechas: string[]; fallos: string[] };
}
export type ResumenRegistro = Pick<Registro, 'id' | 'fecha' | 'origen' | 'estado' | 'resumen'> & { acciones: number };

export interface Historial {
  buscar(id: string): Promise<Registro | null>;
  /** Reserva el id. false = otro lo ha reservado a la vez */
  abrir(r: Registro): Promise<boolean>;
  guardar(r: Registro): Promise<void>;
  lista(max: number): Promise<ResumenRegistro[]>;
}

const CARPETA = ['claude', 'historial'];
const SHARED = { supportsAllDrives: true };
const LIST = { ...SHARED, includeItemsFromAllDrives: true };
const props = (r: Registro) => ({ estado: r.estado, origen: r.origen, fecha: r.fecha, n: String(r.bloque.acciones.length) });
const ids = new Map<string, string>();

async function ficheros(id: string): Promise<{ id: string }[]> {
  const carpeta = await systemFolder(CARPETA, false);
  if (!carpeta) return [];
  const { data } = await getDriveService().files.list({
    q: `'${carpeta}' in parents and name='${escapeDriveQuery(`${id}.json`)}' and trashed=false`,
    fields: 'files(id)', orderBy: 'createdTime', pageSize: 5, ...LIST,
  });
  return (data.files || []).map(f => ({ id: f.id! }));
}

export const historialDrive: Historial = {
  async buscar(id) {
    const f = ids.get(id) ?? (await ficheros(id))[0]?.id;
    if (!f) return null;
    ids.set(id, f);
    return readJsonFile<Registro>(f);
  },
  async abrir(r) {
    const conocido = ids.get(r.id);
    if (conocido) { await this.guardar(r); return true; }
    const carpeta = await systemFolder(CARPETA, true);
    const drive = getDriveService();
    const { data } = await drive.files.create({
      requestBody: { name: `${r.id}.json`, mimeType: 'application/json', parents: [carpeta!], description: r.resumen, properties: props(r) },
      media: { mimeType: 'application/json', body: JSON.stringify(r) }, fields: 'id', ...SHARED,
    });
    // Dos peticiones iguales a la vez (un reintento): gana la que Drive creó primero
    const primero = (await ficheros(r.id))[0]?.id ?? data.id!;
    ids.set(r.id, primero);
    if (primero === data.id) return true;
    await drive.files.update({ fileId: data.id!, requestBody: { trashed: true }, ...SHARED });
    return false;
  },
  async guardar(r) {
    const f = ids.get(r.id) ?? (await ficheros(r.id))[0]?.id;
    if (!f) throw new Error('Se ha perdido el registro del bloque');
    await getDriveService().files.update({
      fileId: f, requestBody: { description: r.resumen, properties: props(r) },
      media: { mimeType: 'application/json', body: JSON.stringify(r) }, ...SHARED,
    });
  },
  async lista(max) {
    const carpeta = await systemFolder(CARPETA, false);
    if (!carpeta) return [];
    const { data } = await getDriveService().files.list({
      q: `'${carpeta}' in parents and trashed=false`, fields: 'files(name, description, properties, createdTime)', orderBy: 'createdTime desc', pageSize: max, ...LIST,
    });
    return (data.files || []).map(f => ({
      id: (f.name || '').replace(/\.json$/, ''), resumen: f.description || '', fecha: f.properties?.fecha || f.createdTime || '',
      estado: (f.properties?.estado || 'hecho') as EstadoBloque, origen: (f.properties?.origen || 'conector') as Registro['origen'], acciones: Number(f.properties?.n || 0),
    }));
  },
};
