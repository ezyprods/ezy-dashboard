/** Pide una canción al descargador y la guarda. Lo usan la página del descargador y el acceso rápido del inicio. */
import { canRecordHere } from './browserRecorder';

export interface SongRequestBody {
  url: string;
  title?: string;
  artist?: string;
  track?: string;
  seconds?: number | null;
  thumbnail?: string;
  videoId?: string;
  /** Otros vídeos de la misma canción, por si YouTube no deja reproducir ese fuera de su web. */
  alternatives?: string[];
  format?: string;
  quality?: string;
  normalize?: boolean;
  trimSilence?: boolean;
  /** Sin usar el PC del estudio aunque esté encendido (se activa con ?sinpc=1, para comprobarlo). */
  sinPc?: boolean;
  /** La baja el programa de este ordenador (localHelper.ts): el servidor solo dice qué vídeo es. */
  ayudante?: boolean;
}

export interface ReadySong {
  id: string;
  enlace: string;
  nombre: string;
  titulo: string;
  miniatura?: string;
  motor: 'pc' | 'servidor' | 'soundcloud';
  /** Cuándo se preparó: el archivo se borra de Drive al día siguiente. */
  at: number;
}

export type SongOutcome =
  | { tipo: 'listo'; song: ReadySong }
  | { tipo: 'espera'; motivo: string; mensaje: string; videoId: string; alternativas?: string[]; titulo?: string; miniatura?: string };

export interface SongProgress { progreso: number; titulo?: string; miniatura?: string }

/** Error que no se arregla repitiendo (vídeo borrado, privado…). */
export class DefinitiveError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Una respuesta con una línea JSON por paso. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function* readSteps(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const reader = body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    const lines = (rest + (value || '')).split('\n');
    rest = done ? '' : lines.pop()!;
    for (const line of lines) {
      if (line.trim()) yield JSON.parse(line);
    }
    if (done) return;
  }
}

/** Lee la respuesta de /process. */
export async function readSongStream(body: ReadableStream<Uint8Array>, onProgress?: (p: SongProgress) => void): Promise<SongOutcome> {
  for await (const step of readSteps(body)) {
    if (step.tipo === 'progreso') onProgress?.(step);
    else if (step.tipo === 'listo') return { tipo: 'listo', song: { ...step, at: Date.now() } };
    else if (step.tipo === 'espera') return step;
    else if (step.tipo === 'error') throw step.definitivo ? new DefinitiveError(step.error) : new Error(step.error);
  }
  throw new Error('Se cortó la conexión. Inténtalo de nuevo.');
}

/** Consigue una canción; repite sola los fallos pasajeros. */
export async function requestSong(body: SongRequestBody, onProgress?: (p: SongProgress) => void, tries = 3): Promise<SongOutcome> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch('/api/tools/ytdl/process', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, graba: canRecordHere() }) });
      if (res.status === 401) throw new DefinitiveError('Tu sesión ha caducado. Recarga la página y vuelve a entrar.');
      if (!res.ok || !res.body) throw new Error('El servidor no responde. Inténtalo de nuevo en un momento.');
      return await readSongStream(res.body, onProgress);
    } catch (e) {
      if (e instanceof DefinitiveError || attempt >= tries) throw e;
      await sleep(2500 * attempt);
    }
  }
}

const EXPIRES_MS = 20 * 3_600_000;
export const isExpired = (song: ReadySong) => Date.now() - song.at > EXPIRES_MS;

export const safeName = (title: string) => title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || 'audio';

/** Lo que puede tardar Drive en empezar a entregar (medido: 0,4-0,9 s; margen para conexiones lentas). */
const BETWEEN_SAVES_MS = 4000;
let turn: Promise<unknown> = Promise.resolve();

/** Guarda en Descargas. De una en una: si se pide otra antes de que empiece, el navegador anula la primera. */
function oneAtATime(start: () => void | Promise<void>, pause = BETWEEN_SAVES_MS): Promise<void> {
  const saved = turn.then(start);
  turn = saved.catch(() => {}).then(() => sleep(pause));
  return saved;
}

function clickLink(href: string, name?: string) {
  const a = document.createElement('a');
  a.href = href;
  if (name) a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Baja una dirección en un marco oculto, sin mover la página: se puede estar grabando otra canción
 * (browserRecorder.ts). Si en vez de un archivo llega una página de error, el marco la carga y se sabe.
 */
function hiddenDownload(href: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe') as HTMLIFrameElement & { credentialless: boolean };
    frame.credentialless = true; // la página va aislada (COEP)
    frame.hidden = true;
    frame.src = href;
    frame.onload = () => { frame.remove(); reject(new Error('Drive no ha entregado el archivo. Inténtalo de nuevo.')); };
    document.body.appendChild(frame);
    setTimeout(resolve, BETWEEN_SAVES_MS);
    setTimeout(() => frame.remove(), 120_000);
  });
}

/** El archivo que ha preparado la plataforma, directo desde Drive. */
export const saveToDownloads = (song: ReadySong) =>
  oneAtATime(() => ('credentialless' in HTMLIFrameElement.prototype ? hiddenDownload(song.enlace) : clickLink(song.enlace)));

/** Un archivo hecho en este ordenador. */
export async function saveBlobToDownloads(blob: Blob, name: string): Promise<void> {
  const href = URL.createObjectURL(blob);
  await oneAtATime(() => clickLink(href, name), 500);
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}
