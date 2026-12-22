import { createHmac, randomBytes } from 'node:crypto';
import { getDriveService, readJsonFile } from '@/lib/drive';
import { secretMatches } from '@/lib/studioAuth';
import { systemFolder } from '@/lib/systemFolder';

/**
 * Llave del conector de Claude: va dentro de su dirección, /api/mcp/<nonce>.<firma>.
 *
 * La firma se comprueba sin tocar Drive (una dirección inventada no cuesta nada) y el nonce tiene
 * que ser el activo, guardado en 00_SISTEMA/claude. Crear otra dirección anula la anterior.
 * La dirección completa solo se enseña al crearla; aquí no se guarda.
 */

const ARCHIVO = 'conexion-claude.json';
const TTL_MS = 60_000;
interface Conexion { nonce: string; creada: string }
let cache: { at: number; valor: Conexion | null } | null = null;

const firma = (nonce: string) => {
  const secreto = process.env.BETTER_AUTH_SECRET;
  if (!secreto) throw new Error('Falta BETTER_AUTH_SECRET');
  return createHmac('sha256', secreto).update(`claude-mcp:${nonce}`).digest('base64url');
};

async function fichero(crear: boolean): Promise<{ carpeta: string | null; id: string | null }> {
  const carpeta = await systemFolder(['claude'], crear);
  if (!carpeta) return { carpeta, id: null };
  const { data } = await getDriveService().files.list({
    q: `'${carpeta}' in parents and name='${ARCHIVO}' and trashed=false`, fields: 'files(id)', orderBy: 'createdTime', pageSize: 1, supportsAllDrives: true, includeItemsFromAllDrives: true,
  });
  return { carpeta, id: data.files?.[0]?.id || null };
}

export async function leerConexion(): Promise<Conexion | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.valor;
  const { id } = await fichero(false);
  const datos = id ? await readJsonFile<Partial<Conexion>>(id) : null;
  cache = { at: Date.now(), valor: datos?.nonce && datos.creada ? { nonce: datos.nonce, creada: datos.creada } : null };
  return cache.valor;
}

async function guardar(valor: Conexion | null) {
  const { carpeta, id } = await fichero(true);
  const media = { mimeType: 'application/json', body: JSON.stringify(valor ?? {}) };
  const drive = getDriveService();
  if (id) await drive.files.update({ fileId: id, media, supportsAllDrives: true });
  else await drive.files.create({ requestBody: { name: ARCHIVO, mimeType: 'application/json', parents: [carpeta!] }, media, supportsAllDrives: true });
  cache = { at: Date.now(), valor };
}

/** Crea la llave (y anula la que hubiera). Solo se devuelve esta vez. */
export async function crearConexion(): Promise<{ clave: string; creada: string }> {
  const valor = { nonce: randomBytes(18).toString('base64url'), creada: new Date().toISOString() };
  await guardar(valor);
  return { clave: `${valor.nonce}.${firma(valor.nonce)}`, creada: valor.creada };
}
export const quitarConexion = () => guardar(null);

export async function claveValida(clave: string): Promise<boolean> {
  const [nonce, sello, ...resto] = clave.split('.');
  if (resto.length || !nonce || !sello || !secretMatches(sello, firma(nonce))) return false;
  return secretMatches(nonce, (await leerConexion())?.nonce);
}
