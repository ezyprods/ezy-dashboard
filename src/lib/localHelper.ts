import { DefinitiveError, readSteps, type SongProgress, type SongRequestBody } from './songDownload';

/**
 * EZY Descargas: el programa que baja las canciones de YouTube en el ordenador de quien usa la web
 * (public/descargas/ayudante.mjs). Se instala una vez, abriendo un archivo; luego va solo, sin ventana.
 *
 * Por qué hace falta: YouTube no entrega sus archivos a servidores ni a páginas web, solo a programas
 * en una conexión normal. Así cada canción tarda segundos y no pasa ni un byte por Vercel ni por Drive.
 */

const BASE = 'http://127.0.0.1:47833';
const API = 1;
const KNOWN_KEY = 'ezy-ayudante';
const LATER_KEY = 'ezy-ayudante-luego';
const LATER_MS = 7 * 86_400_000;

export const HELPER_AT_ONCE = 4;
export const INSTALLER_NAME = 'EZY Descargas.cmd';

export interface HelperStatus {
  listo: boolean;
  /** Primera vez: tanto por ciento de lo que necesita bajar. */
  preparando: number | null;
  problema: string | null;
  /** Si YouTube ha pedido calma, hasta cuándo (ms). */
  hasta: number | null;
}

const store = {
  get: (key: string) => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key: string, value: string) => { try { localStorage.setItem(key, value); } catch {} },
};

/** El programa solo existe para Windows. */
export const canInstallHelper = () => typeof navigator !== 'undefined' && /Windows NT/.test(navigator.userAgent) && !/Mobile/.test(navigator.userAgent);

/** Ya se ha usado en este ordenador. Sin esto no se le busca: el navegador pediría permiso a quien no lo tiene. */
export const helperKnown = () => canInstallHelper() && store.get(KNOWN_KEY) === '1';

export const helperPostponed = () => Date.now() - Number(store.get(LATER_KEY) || 0) < LATER_MS;
export const postponeHelper = () => store.set(LATER_KEY, String(Date.now()));

/** Baja el instalador. Hay que llamarla dentro de un clic. */
export function downloadInstaller() {
  const a = document.createElement('a');
  a.href = `/descargas/${encodeURIComponent(INSTALLER_NAME)}`;
  a.download = INSTALLER_NAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** null: no está abierto, o el navegador no deja hablar con él. La primera vez espera a que se conteste al permiso. */
export async function helperStatus(): Promise<HelperStatus | null> {
  try {
    const res = await fetch(`${BASE}/estado`, { cache: 'no-store', signal: AbortSignal.timeout(60_000) });
    const status = await res.json();
    if (status?.app !== 'ezy-descargas' || status.api !== API) return null;
    store.set(KNOWN_KEY, '1');
    return status;
  } catch {
    return null;
  }
}

/** ¿Ha dicho la persona que no al permiso del navegador para hablar con programas de este ordenador? */
export async function helperBlocked(): Promise<boolean> {
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      return (await navigator.permissions.query({ name: name as PermissionName })).state === 'denied';
    } catch { /* este navegador lo llama de otra forma, o no pide permiso */ }
  }
  return false;
}

/** El programa no contesta: se habrá cerrado o estará poniéndose al día. */
export class HelperGone extends Error {
  constructor() { super('EZY Descargas no contesta. Inténtalo de nuevo en un momento.'); }
}

export type HelperOutcome =
  | { tipo: 'listo'; segundos: number; /** Nombre con el que ha quedado en Descargas. */ archivo?: string; blob?: Blob }
  /** YouTube pide ir más despacio: se podrá otra vez a esa hora. */
  | { tipo: 'espera'; hasta: number };

/** Baja una canción con el programa. La deja en Descargas, o la devuelve si hay que guardarla en otra carpeta. */
export async function helperSong(videos: string[], name: string, options: SongRequestBody, toDownloads: boolean, onProgress?: (p: SongProgress) => void): Promise<HelperOutcome> {
  const { format, quality, normalize, trimSilence } = options;
  try {
    const res = await fetch(`${BASE}/cancion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videos, nombre: name, format, quality, normalize, trimSilence, guardar: toDownloads ? 'descargas' : 'web' }),
    });
    if (!res.ok || !res.body) throw new HelperGone();
    for await (const step of readSteps(res.body)) {
      if (step.tipo === 'progreso') onProgress?.(step);
      else if (step.tipo === 'espera') return { tipo: 'espera', hasta: step.hasta };
      else if (step.tipo === 'error') throw new DefinitiveError(step.error);
      else if (step.tipo === 'listo') {
        if (!step.id) return { tipo: 'listo', segundos: step.segundos, archivo: step.archivo };
        const file = await fetch(`${BASE}/archivo/${step.id}`);
        if (!file.ok) throw new HelperGone();
        return { tipo: 'listo', segundos: step.segundos, blob: await file.blob() };
      }
    }
    throw new HelperGone();
  } catch (e) {
    throw e instanceof DefinitiveError ? e : new HelperGone();
  }
}
