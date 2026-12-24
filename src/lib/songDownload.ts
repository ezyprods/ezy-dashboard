/** Pide una canción al descargador y la guarda. Lo usan la página del descargador y el acceso rápido del inicio. */

export interface SongRequestBody {
  url: string;
  title?: string;
  artist?: string;
  track?: string;
  seconds?: number | null;
  thumbnail?: string;
  videoId?: string;
  format?: string;
  quality?: string;
  normalize?: boolean;
  trimSilence?: boolean;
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
  | { tipo: 'espera'; motivo: string; mensaje: string; videoId: string; titulo?: string; miniatura?: string };

export interface SongProgress { progreso: number; titulo?: string; miniatura?: string }

/** Error que no se arregla repitiendo (vídeo borrado, privado…). */
export class DefinitiveError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Lee la respuesta de /process: una línea JSON por paso. */
export async function readSongStream(body: ReadableStream<Uint8Array>, onProgress?: (p: SongProgress) => void): Promise<SongOutcome> {
  const reader = body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    const lines = (rest + (value || '')).split('\n');
    rest = done ? '' : lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      const step = JSON.parse(line);
      if (step.tipo === 'progreso') onProgress?.(step);
      else if (step.tipo === 'listo') return { tipo: 'listo', song: { ...step, at: Date.now() } };
      else if (step.tipo === 'espera') return step;
      else if (step.tipo === 'error') throw step.definitivo ? new DefinitiveError(step.error) : new Error(step.error);
    }
    if (done) throw new Error('Se cortó la conexión. Inténtalo de nuevo.');
  }
}

/** Consigue una canción; repite sola los fallos pasajeros. */
export async function requestSong(body: SongRequestBody, onProgress?: (p: SongProgress) => void, tries = 3): Promise<SongOutcome> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch('/api/tools/ytdl/process', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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

/** Lo que puede tardar Drive en empezar a entregar (medido: 0,4-0,9 s; margen para conexiones lentas). */
const BETWEEN_SAVES_MS = 4000;
let turn: Promise<unknown> = Promise.resolve();

/** Baja el archivo de Drive a Descargas. De una en una: si se pide otra antes de que empiece, el navegador anula la primera. */
export function saveToDownloads(song: ReadySong): Promise<void> {
  const saved = turn.then(() => {
    const a = document.createElement('a');
    a.href = song.enlace;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
  turn = saved.then(() => sleep(BETWEEN_SAVES_MS));
  return saved;
}
