import { escapeDriveQuery, createFolder, getDriveService, readJsonFile } from '@/lib/drive';
import { getCalendarService } from '@/lib/calendarAuth';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';
import { syncProductionGridToGoogleCalendar } from '@/lib/calendarSync';
import { getLibraryRootId, indexLibrary } from '@/lib/beatLibrary';
import { deletePost, getPost, listPosts, readConnection, savePost } from '@/lib/instagram/store';
import { findJsonFiles, listAllFolders } from '@/lib/studioIndex';
import type { Acceso, Archivo, Evento } from './acceso';
import { cancelarTrabajo, encolarTrabajo, esperarTrabajo, leerEstudio } from './estudio';
import { isoAMadrid } from './lenguaje';

/** `Acceso` de verdad: Google Drive, Google Calendar e Instagram, con la lógica que ya usa la web. */

const TZ = 'Europe/Madrid';
const SHARED = { supportsAllDrives: true };
const LIST = { ...SHARED, includeItemsFromAllDrives: true };
const CAMPOS = 'id, name, mimeType, parents, modifiedTime, size, trashed, webViewLink, appProperties, videoMediaMetadata(width, height, durationMillis), imageMediaMetadata(width, height)';

interface FicheroDrive {
  id?: string | null; name?: string | null; mimeType?: string | null; parents?: string[] | null; modifiedTime?: string | null; size?: string | null;
  trashed?: boolean | null; webViewLink?: string | null; appProperties?: Record<string, string> | null;
  videoMediaMetadata?: { width?: number | null; height?: number | null; durationMillis?: string | null } | null;
  imageMediaMetadata?: { width?: number | null; height?: number | null } | null;
}
export const aArchivo = (f: FicheroDrive): Archivo => ({
  id: f.id!, nombre: f.name || '', mime: f.mimeType || '', padre: f.parents?.[0], modificado: f.modifiedTime || undefined,
  bytes: Number(f.size) || undefined, caduca: Number(f.appProperties?.expiresAt) || null, papelera: !!f.trashed, enlace: f.webViewLink || undefined,
  ancho: f.videoMediaMetadata?.width || f.imageMediaMetadata?.width || undefined,
  alto: f.videoMediaMetadata?.height || f.imageMediaMetadata?.height || undefined,
  segundos: Number(f.videoMediaMetadata?.durationMillis) / 1000 || undefined,
  bpm: f.appProperties?.bpm || undefined, tono: f.appProperties?.key || undefined,
});

export async function listarArchivos(q: string, max = 100, orderBy = 'modifiedTime desc'): Promise<Archivo[]> {
  const { data } = await getDriveService().files.list({ q: `${q} and trashed=false`, fields: `files(${CAMPOS})`, orderBy, pageSize: max, ...LIST });
  return (data.files || []).map(aArchivo);
}

const noExiste = (err: unknown) => [404, 410].includes(Number((err as { code?: number; status?: number })?.code ?? (err as { status?: number })?.status));

const calendario = () => ({ api: getCalendarService(), calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary' });
const masDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
interface EventoGoogle { id?: string | null; status?: string | null; summary?: string | null; description?: string | null; start?: { date?: string | null; dateTime?: string | null }; end?: { date?: string | null; dateTime?: string | null } }
const aEvento = (e: EventoGoogle): Evento => ({
  id: e.id!, titulo: e.summary || '(sin título)', descripcion: e.description || undefined,
  inicio: e.start?.date || isoAMadrid(e.start?.dateTime || new Date(0).toISOString()),
  // Google guarda el día siguiente al último
  fin: e.end?.date ? masDias(e.end.date, -1) : isoAMadrid(e.end?.dateTime || new Date(0).toISOString()),
});

export const accesoDrive: Acceso = {
  ahora: () => new Date(),
  raiz: DRIVE_ROOT_FOLDER_ID,
  carpetas: () => listAllFolders(true),
  async leerJson(carpeta, nombre) {
    const { data } = await getDriveService().files.list({
      q: `name='${escapeDriveQuery(nombre)}' and '${escapeDriveQuery(carpeta)}' in parents and trashed=false`,
      fields: 'files(id)', orderBy: 'modifiedTime desc', pageSize: 1, ...LIST,
    });
    const id = data.files?.[0]?.id || null;
    return { id, datos: id ? await readJsonFile(id) : null };
  },
  carpetasCon: async nombre => [...(await findJsonFiles(nombre)).keys()],
  async guardarJson(carpeta, nombre, id, datos) {
    const media = { mimeType: 'application/json', body: JSON.stringify(datos, null, 2) };
    const drive = getDriveService();
    if (id) { await drive.files.update({ fileId: id, media, ...SHARED }); return id; }
    return (await drive.files.create({ requestBody: { name: nombre, mimeType: 'application/json', parents: [carpeta] }, media, fields: 'id', ...SHARED })).data.id!;
  },
  crearCarpeta: createFolder,
  async archivo(id) {
    try { return aArchivo((await getDriveService().files.get({ fileId: id, fields: CAMPOS, ...SHARED })).data as FicheroDrive); }
    catch (err) { if (noExiste(err)) return null; throw err; }
  },
  buscarArchivos: texto => listarArchivos(`name contains '${escapeDriveQuery(texto)}'`),
  contenido: carpeta => listarArchivos(`'${escapeDriveQuery(carpeta)}' in parents`, 1000),
  async cambiarArchivo(id, c, padreActual) {
    await getDriveService().files.update({
      fileId: id,
      ...(c.padre && { addParents: c.padre, removeParents: padreActual }),
      requestBody: {
        ...(c.nombre !== undefined && { name: c.nombre }),
        ...(c.papelera !== undefined && { trashed: c.papelera }),
        // Las mismas marcas que setFileExpiration; null las quita
        ...(c.caduca !== undefined && { appProperties: { isTemporary: c.caduca ? 'true' : null, expiresAt: c.caduca ? String(c.caduca) : null } as unknown as Record<string, string> }),
      },
      ...SHARED,
    });
  },
  async biblioteca() {
    const raiz = await getLibraryRootId();
    return { raiz, indice: await indexLibrary(raiz) };
  },
  sincronizarMatriz: syncProductionGridToGoogleCalendar,
  async evento(id) {
    const { api, calendarId } = calendario();
    try {
      const { data } = await api.events.get({ calendarId, eventId: id });
      return data.status === 'cancelled' ? null : aEvento(data);
    } catch (err) { if (noExiste(err) || Number((err as { code?: number })?.code) === 400) return null; throw err; }
  },
  async eventos(desde, hasta, texto) {
    const { api, calendarId } = calendario();
    const { data } = await api.events.list({ calendarId, timeMin: desde, timeMax: hasta, q: texto, singleEvents: true, orderBy: 'startTime', maxResults: 250 });
    return (data.items || []).map(aEvento);
  },
  async guardarEvento(e) {
    const { api, calendarId } = calendario();
    const dia = e.inicio.length === 10;
    const requestBody = {
      summary: e.titulo, description: e.descripcion || '',
      // El campo que no se usa va a null: así un evento puede pasar de todo el día a tener hora y al revés
      start: dia ? { date: e.inicio, dateTime: null } : { dateTime: `${e.inicio}:00`, timeZone: TZ, date: null },
      end: dia ? { date: masDias(e.fin, 1), dateTime: null } : { dateTime: `${e.fin}:00`, timeZone: TZ, date: null },
    };
    const { data } = e.id ? await api.events.patch({ calendarId, eventId: e.id, requestBody }) : await api.events.insert({ calendarId, requestBody });
    return data.id!;
  },
  async borrarEvento(id) {
    const { api, calendarId } = calendario();
    try { await api.events.delete({ calendarId, eventId: id }); } catch (err) { if (!noExiste(err)) throw err; }
  },
  instagramConectado: async () => !!(await readConnection()),
  publicaciones: () => listPosts(),
  publicacion: getPost,
  guardarPublicacion: async p => { await savePost(p); },
  borrarPublicacion: deletePost,
  estudio: leerEstudio,
  encolar: encolarTrabajo,
  respuesta: esperarTrabajo,
  cancelarTrabajo,
};
