import { CHANNELS, RATE, type Recording } from './recordingEncoder';

/**
 * Consigue una canción de YouTube en el propio navegador, sin servidor ni otro ordenador: la
 * reproduce en el reproductor oficial y graba el sonido de esta pestaña (sin que se oiga).
 *
 * Por qué así: YouTube rechaza a los servidores, y no deja que otra página lea sus archivos. Su
 * reproductor, en cambio, funciona en cualquier ordenador. No pasa ni un byte por Vercel ni por Drive.
 *
 * Medido contra el original: mismo contenido de principio a fin sin cortes (desfase constante) y
 * mismos agudos; solo cambia el volumen, que YouTube baja y aquí se devuelve a su sitio.
 *
 * Límites: tarda lo que dura la canción y necesita Chrome, Edge u otro Chromium de ordenador
 * (los demás, y los móviles, no dejan grabar el sonido de una pestaña).
 */

const START_TIMEOUT_MS = 25_000;
/** Si ya suena algo pero la canción no empieza, es un anuncio: se le deja terminar. */
const AD_TIMEOUT_MS = 120_000;
const MAX_TAKES = 3;
export type RecordFailure =
  | 'permiso' // no ha dejado compartir la pestaña, o sin sonido
  | 'video' // YouTube no deja reproducir este vídeo fuera de su web
  | 'corte' // se ha parado a mitad (conexión)
  | 'parado'; // el usuario ha dejado de compartir

export class RecordError extends Error {
  constructor(public kind: RecordFailure, message: string) { super(message); }
}

interface YTPlayer {
  playVideo(): void;
  unMute(): void;
  setVolume(volume: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVideoData?(): { isLive?: boolean };
}
interface YTApi {
  Player: new (el: HTMLIFrameElement, opts: { events: { onReady: () => void; onError: (e: { data: number }) => void; onStateChange: (e: { data: number }) => void } }) => YTPlayer;
}
type YTWindow = Window & { YT?: YTApi; onYouTubeIframeAPIReady?: () => void };

export function canRecordHere(): boolean {
  if (typeof window === 'undefined' || typeof AudioWorkletNode === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) return false;
  const ua = (navigator as Navigator & { userAgentData?: { mobile: boolean; brands: { brand: string }[] } }).userAgentData;
  return !!ua && !ua.mobile && ua.brands.some((b) => b.brand === 'Chromium') && 'credentialless' in HTMLIFrameElement.prototype;
}

let api: Promise<YTApi> | null = null;
function loadApi(): Promise<YTApi> {
  const w = window as YTWindow;
  if (w.YT?.Player) return Promise.resolve(w.YT);
  api ??= new Promise<YTApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => { api = null; script.remove(); reject(new RecordError('corte', 'No se pudo cargar el reproductor de YouTube.')); };
    const timer = setTimeout(fail, 15_000);
    w.onYouTubeIframeAPIReady = () => { clearTimeout(timer); resolve(w.YT!); };
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => { clearTimeout(timer); fail(); };
    document.head.append(script);
  });
  return api;
}

const WORKLET = `registerProcessor('ezy-grabador', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${4096 * CHANNELS}); this.n = 0; }
  process([input]) {
    const l = input[0], r = input[1] || l, len = l ? l.length : 128;
    for (let i = 0; i < len; i++) { this.buf[this.n++] = l ? l[i] : 0; this.buf[this.n++] = r ? r[i] : 0; }
    if (this.n >= this.buf.length) { this.port.postMessage(this.buf, [this.buf.buffer]); this.buf = new Float32Array(${4096 * CHANNELS}); this.n = 0; }
    return true;
  }
});`;

/**
 * Vigila que no se pierda ni se cuele nada: la diferencia entre el reloj de la grabación y el de la
 * canción no debe cambiar. Medido: varía 0,01 s; con el ordenador saturado hay lecturas sueltas
 * a 0,16 s (la página se entera tarde), por eso solo cuenta un desvío que se mantiene.
 */
export function clockWatch() {
  const first: number[] = [];
  let base = 0;
  let off = 0;
  return {
    /** La diferencia al empezar, para saber dónde arranca la canción. */
    get start() { return median(first); },
    /** false si la grabación se ha descuadrado. */
    add(gap: number): boolean {
      if (first.length < 24) {
        first.push(gap);
        if (first.length === 24) base = median(first);
        return true;
      }
      if (Math.abs(gap - base) > 0.12) return ++off < 12;
      off = 0;
      base += (gap - base) * 0.002; // en una mezcla de horas, los dos relojes se separan poco a poco
      return true;
    },
  };
}
const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

/**
 * Dónde empieza y acaba la canción dentro de lo grabado. `offset` es la diferencia entre el reloj de la
 * grabación y el de YouTube, que no es exacto: si el sonido empieza un poco antes, se respeta. Si se
 * oía algo mucho antes, era un anuncio, y manda el reloj.
 */
export function cutPoints(o: { frames: number; offset: number; firstSound: number; duration: number }): { startFrame: number; endFrame: number } {
  const clock = Math.round(o.offset * RATE);
  const early = clock - o.firstSound;
  const startFrame = Math.max(0, early > 0 && early <= 0.5 * RATE ? o.firstSound : clock);
  return { startFrame, endFrame: Math.min(o.frames, startFrame + Math.ceil((o.duration + 0.1) * RATE)) };
}

export interface Recorder {
  record(videoId: string, onTime?: (seconds: number, total: number) => void): Promise<Recording>;
  close(): void;
}

/** Pide permiso para grabar esta pestaña. Hay que llamarla dentro de un clic. */
export async function openRecorder(holder: () => HTMLElement | null, onClose: () => void, onHush?: () => void): Promise<Recorder> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: 16, height: 16, frameRate: 1 },
      audio: { suppressLocalAudioPlayback: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: CHANNELS, sampleRate: RATE },
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude',
    } as DisplayMediaStreamOptions);
  } catch (e) {
    const denied = (e as DOMException)?.name === 'NotAllowedError';
    throw new RecordError('permiso', denied ? 'Falta tu permiso para compartir esta pestaña.' : 'Este navegador no deja grabar la pestaña. Abre la página en Chrome o Edge.');
  }
  const track = stream.getAudioTracks()[0];
  const surface = (stream.getVideoTracks()[0]?.getSettings() as { displaySurface?: string })?.displaySurface;
  if (!track || (surface && surface !== 'browser')) {
    stream.getTracks().forEach((t) => t.stop());
    throw new RecordError('permiso', 'Comparte «Esta pestaña» y deja activada la opción de compartir también el audio.');
  }

  const ctx = new AudioContext({ sampleRate: RATE });
  const moduleUrl = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  await ctx.audioWorklet.addModule(moduleUrl);
  URL.revokeObjectURL(moduleUrl);
  const node = new AudioWorkletNode(ctx, 'ezy-grabador', { channelCount: CHANNELS, channelCountMode: 'explicit' });
  ctx.createMediaStreamSource(new MediaStream([track])).connect(node);
  await ctx.resume();

  let closed = false;
  let sink: ((chunk: Float32Array<ArrayBuffer>) => void) | null = null;
  let abort: ((e: RecordError) => void) | null = null;
  node.port.onmessage = (e) => sink?.(e.data);

  // Lo que suene en esta pestaña entraría en la canción
  const hush = (e: Event) => { if (sink && e.target instanceof HTMLMediaElement) { e.target.pause(); onHush?.(); } };
  document.addEventListener('play', hush, true);

  // Que el ordenador no se suspenda a mitad de una lista larga
  let awake: WakeLockSentinel | null = null;
  const stayAwake = async () => {
    if (closed || document.hidden || (awake && !awake.released)) return;
    const lock = await navigator.wakeLock?.request('screen').catch(() => null);
    if (closed) lock?.release().catch(() => {});
    else awake = lock ?? null;
  };
  document.addEventListener('visibilitychange', stayAwake);

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('visibilitychange', stayAwake);
    awake?.release().catch(() => {});
    abort?.(new RecordError('parado', 'Has dejado de compartir la pestaña.'));
    stream.getTracks().forEach((t) => t.stop());
    document.removeEventListener('play', hush, true);
    ctx.close().catch(() => {});
    holder()?.replaceChildren();
    onClose();
  };
  stream.getTracks().forEach((t) => t.addEventListener('ended', close));
  stayAwake();

  const take = async (videoId: string, onTime?: (seconds: number, total: number) => void): Promise<Recording> => {
    const yt = await loadApi();
    const place = holder();
    if (closed || !place) throw new RecordError('parado', 'La grabación se ha cerrado.');
    document.querySelectorAll<HTMLMediaElement>('audio, video').forEach((m) => m.pause());

    const frame = document.createElement('iframe');
    // La página va aislada (COEP): sin esto el navegador no deja incrustar YouTube
    (frame as HTMLIFrameElement & { credentialless: boolean }).credentialless = true;
    frame.allow = 'autoplay; encrypted-media';
    frame.title = 'Reproductor de YouTube';
    frame.className = 'w-full h-full pointer-events-none';
    frame.src = `https://www.youtube.com/embed/${videoId}?enablejsapi=1&playsinline=1&controls=0&rel=0&iv_load_policy=3&origin=${encodeURIComponent(location.origin)}`;
    place.replaceChildren(frame);

    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      return await new Promise<Recording>((resolve, reject) => {
        abort = reject;
        const parts: Blob[] = [];
        let pending: Float32Array<ArrayBuffer>[] = [];
        let frames = 0;
        let peak = 0;
        let firstSound = Infinity;
        const clock = clockWatch();
        let playing = false;
        let ending = false;
        const started = Date.now();
        const cut = () => reject(new RecordError('corte', 'La conexión se ha cortado mientras sonaba la canción.'));

        const finish = () => {
          const duration = player.getDuration();
          sink = null;
          parts.push(new Blob(pending));
          const points = cutPoints({ frames, offset: clock.start, firstSound, duration });
          if (peak < 0.002) return reject(new RecordError('permiso', 'No ha llegado sonido. Comprueba que la pestaña no esté silenciada y vuelve a compartirla con el audio activado.'));
          if (!duration || (points.endFrame - points.startFrame) / RATE < duration - 0.5) return cut();
          resolve({ pcm: new Blob(parts), peak, ...points });
        };

        const player = new yt.Player(frame, {
          events: {
            onReady: () => {
              sink = (chunk) => {
                pending.push(chunk);
                for (let i = 0; i < chunk.length; i++) {
                  const v = Math.abs(chunk[i]);
                  if (v > peak) peak = v;
                  if (v > 1e-4 && firstSound === Infinity) firstSound = frames + (i >> 1);
                }
                frames += chunk.length / CHANNELS;
                if (pending.length >= 120) { parts.push(new Blob(pending)); pending = []; }
                if (ending) return;
                const now = player.getCurrentTime();
                if (player.getPlayerState() !== 1 || now < 0.2) return;
                if (!playing) {
                  // Un directo no tiene principio ni final: se nota porque no empieza en cero
                  if (player.getVideoData?.().isLive || now > 60) return reject(new RecordError('video', 'Es un directo: podrás bajarlo cuando termine.'));
                  playing = true;
                  peak = 0; // lo de antes era un anuncio o silencio
                }
                if (!clock.add(frames / RATE - now)) return cut();
                onTime?.(now, player.getDuration());
              };
              player.unMute();
              player.setVolume(100);
              player.playVideo();
            },
            onError: ({ data }) => reject(data === 5
              ? new RecordError('corte', 'YouTube ha dejado de enviar la canción.')
              : new RecordError('video', 'YouTube no deja reproducir este vídeo fuera de su web.')),
            onStateChange: ({ data }) => {
              // Parada a mitad (sin datos o con la tecla multimedia): quedaría un hueco, así que se empieza de nuevo
              const midway = playing && !ending && player.getCurrentTime() < player.getDuration() - 1;
              if ((data === 2 || data === 3) && midway) return cut();
              if (data === 2 && !ending) player.playVideo();
              if (data === 0 && !ending) { ending = true; setTimeout(finish, 500); }
            },
          },
        });

        let lastFrames = 0;
        let still = 0;
        timer = setInterval(() => {
          if (!playing && Date.now() - started > (peak > 0.002 ? AD_TIMEOUT_MS : START_TIMEOUT_MS)) return cut();
          still = playing && frames === lastFrames ? still + 1 : 0;
          lastFrames = frames;
          if (still > 5) cut();
        }, 1000);
      });
    } finally {
      clearInterval(timer);
      sink = null;
      abort = null;
      frame.remove();
    }
  };

  return {
    close,
    async record(videoId, onTime) {
      for (let attempt = 1; ; attempt++) {
        try {
          return await take(videoId, onTime);
        } catch (e) {
          if (!(e instanceof RecordError) || e.kind !== 'corte' || closed) throw e;
          if (!navigator.onLine) {
            // Sin internet no cuenta como intento: se empieza de nuevo cuando vuelva
            await new Promise<void>((resolve) => {
              const check = setInterval(() => { if (navigator.onLine || closed) { clearInterval(check); resolve(); } }, 1000);
            });
            attempt = 0;
          } else if (attempt >= MAX_TAKES) throw e;
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        }
      }
    },
  };
}
