'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Loader2,
  Download,
  CheckCircle2,
  Play,
  Music,
  Search,
  RefreshCw,
  ListMusic,
  Check,
  X,
  Sliders,
  ClipboardPaste,
  Sparkles,
  Edit3,
  Volume2,
  Scissors,
  Settings2,
  ChevronDown,
  ChevronUp,
  Heart,
  Library,
  Lock,
  LogOut,
  TriangleAlert,
  FolderOpen,
  RotateCcw,
  Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { RecordError, canRecordHere, openRecorder, type Recorder } from '@/lib/browserRecorder';
import { encodeRecording, type Recording } from '@/lib/recordingEncoder';
import { HELPER_AT_ONCE, HelperGone, INSTALLER_NAME, helperSong } from '@/lib/localHelper';
import { useLocalHelper } from '@/lib/hooks/useLocalHelper';
import { parseLink } from '@/app/api/tools/ytdl/links';
import { DefinitiveError, isExpired, requestSong, safeName, saveBlobToDownloads, saveToDownloads, type ReadySong, type SongRequestBody } from '@/lib/songDownload';

interface YtdlTask {
  id: string;
  url: string;
  title: string;
  thumbnail?: string;
  platform?: string;
  format?: string;
  quality?: string;
  status: 'analysing' | 'queued' | 'downloading' | 'waiting' | 'completed' | 'error';
  progress: number;
  /** Motivo del fallo o de la espera. */
  message?: string;
  startTime: number;
  request?: SongRequestBody;
  song?: ReadySong;
  /** Se está bajando (o se ha bajado) en este ordenador, sin pasar por la plataforma. */
  local?: boolean;
}

/** Canciones en espera, guardadas en este navegador para seguir con ellas al volver a abrir la página. */
const WAITING_KEY = 'ezy-descargas-en-espera';
const WAITING_MAX_MS = 7 * 86_400_000;
const CHECK_WAITING_MS = 60_000;
const CONCURRENCY = 2;
/** Cuánto se sigue compartiendo la pestaña sin nada que bajar, por si se pega otro enlace. */
const IDLE_CLOSE_MS = 5 * 60_000;
/** Cuántas canciones recién grabadas se guardan en memoria para volver a bajarlas al momento. */
const KEEP_FILES = 10;

interface PlaylistTrackItem {
  videoId: string;
  url: string;
  title: string;
  thumbnail: string;
  artist?: string;
  trackName?: string;
  seconds?: number | null;
}

interface PlaylistPromptData {
  type: 'pure_playlist' | 'video_with_playlist';
  singleVideo?: {
    title: string;
    thumbnail: string;
    resolvedUrl: string;
    platform: string;
  };
  playlist: {
    id: string;
    title: string;
    trackCount: number;
    thumbnail?: string;
    tracks: PlaylistTrackItem[];
    /** Spotify only let us read part of it (see limitReason). */
    isTruncated?: boolean;
    limitReason?: 'connect' | 'not_owner' | null;
  };
}

interface SpotifyStatus {
  configured: boolean;
  connected: boolean;
  displayName: string | null;
}

interface MySpotifyPlaylist {
  id: string;
  name: string;
  url: string;
  thumbnail: string;
  trackCount: number | null;
  owner: string;
  fullAccess: boolean;
}

interface CustomConfirmData {
  url: string;
  resolvedUrl: string;
  title: string;
  thumbnail?: string;
  platform: string;
  artist?: string;
  track?: string;
  seconds?: number | null;
}

const newId = () => Math.random().toString(36).substring(2, 15);

export function MusicDownloader() {
  const [url, setUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [tasks, setTasks] = useState<YtdlTask[]>([]);
  const [playlistPrompt, setPlaylistPrompt] = useState<PlaylistPromptData | null>(null);
  const [customConfirm, setCustomConfirm] = useState<CustomConfirmData | null>(null);
  const [customTitleInput, setCustomTitleInput] = useState('');
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);

  // Settings state (matching yt-to-mp3-local capabilities)
  const [audioFormat, setAudioFormat] = useState<'mp3' | 'wav' | 'flac' | 'm4a'>('mp3');
  const [audioQuality, setAudioQuality] = useState<'320' | '256' | '192' | '128'>('320');
  const [namingMode, setNamingMode] = useState<'auto' | 'custom'>('auto');
  const [normalizeVolume, setNormalizeVolume] = useState(false);
  const [trimSilence, setTrimSilence] = useState(false);

  // Spotify account connection (needed to read full playlists & Liked Songs)
  const [spotify, setSpotify] = useState<SpotifyStatus | null>(null);
  const [myPlaylists, setMyPlaylists] = useState<MySpotifyPlaylist[] | null>(null);
  const [showMyPlaylists, setShowMyPlaylists] = useState(false);
  const [loadingMyPlaylists, setLoadingMyPlaylists] = useState(false);

  const refreshSpotifyStatus = async () => {
    try {
      const res = await fetch('/api/spotify/session', { cache: 'no-store' });
      if (res.ok) setSpotify(await res.json());
    } catch (e) {}
  };

  useEffect(() => {
    refreshSpotifyStatus();
  }, []);

  const connectSpotify = () => {
    window.location.href = '/api/spotify/login';
  };

  const disconnectSpotify = async () => {
    await fetch('/api/spotify/session', { method: 'DELETE' });
    setMyPlaylists(null);
    setShowMyPlaylists(false);
    await refreshSpotifyStatus();
    toast.success('Spotify desconectado');
  };

  const openMyPlaylists = async () => {
    setShowMyPlaylists(true);
    if (myPlaylists) return;
    setLoadingMyPlaylists(true);
    try {
      const res = await fetch('/api/spotify/playlists', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudieron cargar tus playlists');
      setMyPlaylists(data.playlists);
    } catch (e: any) {
      toast.error(e.message);
      setShowMyPlaylists(false);
      await refreshSpotifyStatus();
    } finally {
      setLoadingMyPlaylists(false);
    }
  };

  const patchTask = useCallback((id: string, change: Partial<YtdlTask> | ((t: YtdlTask) => Partial<YtdlTask>)) => {
    setTasks(prev => prev.map(t => t.id === id ? { ...t, ...(typeof change === 'function' ? change(t) : change) } : t));
  }, []);

  // Optional destination folder (File System Access API, Chrome/Edge only). It
  // lives only in memory on purpose: reloading the page drops it and files go
  // back to the browser's Descargas folder. The ref lets playlist workers that
  // are already running pick up a folder changed mid-batch.
  const [canPickFolder, setCanPickFolder] = useState(false);
  const [saveDir, setSaveDir] = useState<FileSystemDirectoryHandle | null>(null);
  const saveDirRef = useRef<FileSystemDirectoryHandle | null>(null);
  const lastCheck = useRef(0);
  // Where each task's file ended up, for the status line.
  const [savedTo, setSavedTo] = useState<Record<string, string>>({});

  useEffect(() => {
    setCanPickFolder(typeof (window as any).showDirectoryPicker === 'function');
  }, []);

  const changeSaveDir = (dir: FileSystemDirectoryHandle | null) => {
    saveDirRef.current = dir;
    setSaveDir(dir);
  };

  const pickSaveDir = async () => {
    try {
      const dir: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({ id: 'mp3-downloader', mode: 'readwrite', startIn: 'downloads' });
      changeSaveDir(dir);
      toast.success(`Las descargas se guardarán en "${dir.name}" hasta que recargues la página`);
    } catch (e: any) {
      if (e?.name !== 'AbortError') toast.error('No se pudo usar esa carpeta');
    }
  };

  // Mirrors the browser's "name (1).mp3" so nothing in the folder is overwritten.
  const uniqueFileName = async (dir: FileSystemDirectoryHandle, name: string) => {
    const dot = name.lastIndexOf('.');
    const base = name.slice(0, dot);
    const ext = name.slice(dot);
    for (let i = 0; ; i++) {
      const candidate = i === 0 ? name : `${base} (${i})${ext}`;
      try {
        await dir.getFileHandle(candidate);
      } catch (e: any) {
        if (e?.name === 'NotFoundError') return candidate;
      }
    }
  };

  const writeToDir = async (dir: FileSystemDirectoryHandle, name: string, blob: Blob) => {
    const fileHandle = await dir.getFileHandle(await uniqueFileName(dir, name), { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
  };

  /** Guarda la canción ya preparada en la carpeta elegida o, si no hay, en Descargas. */
  const saveSong = useCallback(async (taskId: string, song: ReadySong) => {
    const dir = saveDirRef.current;
    if (dir) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch(`/api/tools/ytdl/file?id=${song.id}`);
          if (res.status === 503) break; // límite de Vercel: a Descargas, que sale directa de Drive
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const expected = Number(res.headers.get('Content-Length') || 0);
          if (blob.size < 1024 || (expected && blob.size !== expected)) throw new Error('Archivo incompleto');
          await writeToDir(dir, song.nombre, blob);
          setSavedTo(prev => ({ ...prev, [taskId]: dir.name }));
          return;
        } catch {
          await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
      toast.error(`No se pudo guardar en "${dir.name}". Se ha guardado en Descargas.`, { id: 'save-dir-fallback' });
    }
    await saveToDownloads(song);
    setSavedTo(prev => ({ ...prev, [taskId]: 'Descargas' }));
  }, []);

  /** Guarda un archivo hecho en este ordenador, en el mismo sitio que los demás. */
  const saveLocal = useCallback(async (taskId: string, blob: Blob, name: string) => {
    const dir = saveDirRef.current;
    if (dir) {
      try {
        await writeToDir(dir, name, blob);
        setSavedTo(prev => ({ ...prev, [taskId]: dir.name }));
        return;
      } catch {
        toast.error(`No se pudo guardar en "${dir.name}". Se ha guardado en Descargas.`, { id: 'save-dir-fallback' });
      }
    }
    await saveBlobToDownloads(blob, name);
    setSavedTo(prev => ({ ...prev, [taskId]: 'Descargas' }));
  }, []);

  // ── Cola: todas las canciones pasan por aquí, de dos en dos ──
  const queueRef = useRef<{ id: string; body: SongRequestBody }[]>([]);
  const runningRef = useRef(new Set<string>());

  // ── EZY Descargas: el programa de este ordenador, que baja las de YouTube en segundos ──
  const helper = useLocalHelper();

  /** Baja la canción con el programa. false: no está, o esta no es para él; va por el camino de siempre. */
  const runWithHelper = useCallback(async (id: string, body: SongRequestBody): Promise<boolean> => {
    if (!(await helper.ready())) return false;
    const link = parseLink(body.url);
    let request = body;
    if (!request.videoId) {
      if (link.kind === 'youtube' && link.videoId && body.title) request = { ...body, videoId: link.videoId };
      else if (link.kind === 'soundcloud' || link.kind === 'other') return false;
      else {
        const found = await requestSong({ ...body, ayudante: true });
        if (found.tipo !== 'espera') return false;
        request = { ...body, title: found.titulo || body.title, thumbnail: body.thumbnail || found.miniatura, videoId: found.videoId, alternatives: found.alternativas };
      }
    }
    const title = request.title || 'audio';
    patchTask(id, { title, thumbnail: request.thumbnail, request, local: true });
    for (let attempt = 0; ; attempt++) {
      const dir = saveDirRef.current;
      try {
        const outcome = await helperSong([request.videoId!, ...(request.alternatives || [])], safeName(title), request, !dir,
          p => patchTask(id, t => ({ progress: Math.max(t.progress, p.progreso) })));
        if (outcome.tipo === 'espera') {
          const at = new Date(outcome.hasta).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
          patchTask(id, { status: 'waiting', progress: 0, message: `YouTube pide ir más despacio. Sigue sola a las ${at}` });
          return true;
        }
        if (outcome.blob) await saveLocal(id, outcome.blob, `${safeName(title)}.${request.format || 'mp3'}`);
        else setSavedTo(prev => ({ ...prev, [id]: 'Descargas' }));
        patchTask(id, { status: 'completed', progress: 100 });
        return true;
      } catch (e) {
        if (!(e instanceof HelperGone)) throw e;
        if (attempt >= 2 || !(await helper.recover())) return false;
      }
    }
  }, [helper, patchTask, saveLocal]);

  const runTask = useCallback(async (id: string, body: SongRequestBody) => {
    patchTask(id, { status: 'downloading', progress: 5, message: undefined, local: false });
    try {
      if (await runWithHelper(id, body)) return;
      patchTask(id, { local: false });
      const outcome = await requestSong(body, p => patchTask(id, t => ({
        progress: Math.max(t.progress, p.progreso),
        title: p.titulo || t.title,
        thumbnail: t.thumbnail || p.miniatura,
      })));
      if (outcome.tipo === 'espera') {
        patchTask(id, t => ({
          status: 'waiting',
          message: outcome.mensaje,
          request: { ...body, title: outcome.titulo || t.title, thumbnail: t.thumbnail || outcome.miniatura, videoId: outcome.videoId, alternatives: outcome.alternativas },
        }));
        return;
      }
      patchTask(id, { status: 'completed', progress: 100, title: outcome.song.titulo, song: outcome.song });
      await saveSong(id, outcome.song);
    } catch (e) {
      patchTask(id, { status: 'error', message: e instanceof Error ? e.message : 'Error en la descarga' });
    }
  }, [patchTask, saveSong, runWithHelper]);

  const pump = useCallback(() => {
    while (runningRef.current.size < (helper.isReady() ? HELPER_AT_ONCE : CONCURRENCY) && queueRef.current.length) {
      const { id, body } = queueRef.current.shift()!;
      runningRef.current.add(id);
      runTask(id, body).finally(() => {
        runningRef.current.delete(id);
        pump();
      });
    }
  }, [runTask, helper]);

  const enqueue = useCallback((id: string, body: SongRequestBody) => {
    if (runningRef.current.has(id) || queueRef.current.some(q => q.id === id)) return;
    patchTask(id, { status: 'queued', request: body, message: undefined });
    queueRef.current.push({ id, body });
    pump();
  }, [patchTask, pump]);

  const removeTask = (id: string) => {
    queueRef.current = queueRef.current.filter(q => q.id !== id);
    setTasks(prev => prev.filter(t => t.id !== id));
  };

  // ── Canciones en espera: YouTube no se las da a la plataforma. Las graba este navegador (abajo) ──
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const restore = () => {
      try {
        const saved: YtdlTask[] = JSON.parse(localStorage.getItem(WAITING_KEY) || '[]');
        const alive = saved.filter(t => t?.id && t.request && Date.now() - t.startTime < WAITING_MAX_MS);
        if (alive.length) setTasks(prev => [...prev, ...alive.filter(t => !prev.some(p => p.id === t.id))]);
      } catch {}
      setRestored(true);
    };
    if (!navigator.locks) return restore();
    // Con dos pestañas abiertas, solo una lleva la lista guardada: si no, bajarían lo mismo las dos
    const stop = new AbortController();
    let release = () => {};
    navigator.locks.request(WAITING_KEY, { signal: stop.signal }, () => {
      restore();
      return new Promise<void>(resolve => { release = resolve; });
    }).catch(() => {});
    return () => { stop.abort(); release(); };
  }, []);

  const waiting = tasks.filter(t => t.status === 'waiting');
  const waitingRef = useRef(waiting);
  useEffect(() => {
    waitingRef.current = waiting;
    if (!restored) return;
    try {
      // También las que están reintentándose: si se cierra la página a medias, no se pierden
      const pending = tasks.filter(t => t.request?.videoId && ['waiting', 'queued', 'downloading'].includes(t.status));
      if (pending.length) localStorage.setItem(WAITING_KEY, JSON.stringify(pending.map(t => ({ ...t, status: 'waiting', progress: 0 }))));
      else localStorage.removeItem(WAITING_KEY);
    } catch {}
  });

  const hasWaiting = waiting.length > 0;
  const helperReady = helper.state === 'ready';
  useEffect(() => {
    if (!helperReady) return;
    lastCheck.current = 0; // las que esperaban empiezan ya
    pump();
  }, [helperReady, pump]);
  useEffect(() => {
    if (!hasWaiting) return;
    let alive = true;
    const check = async () => {
      if (document.hidden && Date.now() - lastCheck.current < 5 * CHECK_WAITING_MS) return;
      lastCheck.current = Date.now();
      try {
        if (helperReady) {
          const status = await helper.look();
          if (alive && status?.listo && !status.hasta) for (const t of [...waitingRef.current].reverse()) enqueue(t.id, t.request!);
          return;
        }
        if (withoutPc.current) return;
        const res = await fetch('/api/tools/ytdl/status', { cache: 'no-store' });
        if (!res.ok || !alive) return;
        const { online, limitedUntil } = await res.json();
        platformReady.current = online && !limitedUntil;
        if (online && !limitedUntil) for (const t of [...waitingRef.current].reverse()) enqueue(t.id, t.request!);
      } catch {}
    };
    if (Date.now() - lastCheck.current > CHECK_WAITING_MS) check();
    const timer = setInterval(check, CHECK_WAITING_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [hasWaiting, enqueue, helperReady, helper]);

  // ── Bajar en este ordenador: sin PC del estudio, sin instalar nada y sin gastar Vercel ──
  const recorderRef = useRef<Recorder | null>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const localFiles = useRef(new Map<string, { blob: Blob; name: string }>());
  /** ¿Puede la plataforma con YouTube ahora mismo? null: todavía no se sabe. */
  const platformReady = useRef<boolean | null>(null);
  /** Con ?sinpc=1 en la dirección se ignora el PC del estudio, para comprobar que no hace falta. */
  const withoutPc = useRef(false);
  const [canRecord, setCanRecord] = useState<boolean | null>(null);
  const [recorder, setRecorder] = useState<'off' | 'asking' | 'on'>('off');
  const [recording, setRecording] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    setCanRecord(canRecordHere());
    withoutPc.current = new URLSearchParams(window.location.search).get('sinpc') === '1';
    if (withoutPc.current) platformReady.current = false;
    else fetch('/api/tools/ytdl/status', { cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(s => { if (s) platformReady.current = s.online && !s.limitedUntil; })
      .catch(() => {});
    return () => recorderRef.current?.close();
  }, []);

  /** Pide compartir la pestaña. El navegador solo lo permite como respuesta directa a un clic. */
  const startRecorder = async () => {
    if (recorderRef.current || recorder !== 'off') return;
    setRecorder('asking');
    try {
      recorderRef.current = await openRecorder(() => playerRef.current, () => { recorderRef.current = null; setRecorder('off'); },
        () => toast('Mientras se baja una canción, en esta pestaña no puede sonar nada más.', { id: 'hush' }));
      setRecorder('on');
    } catch (e) {
      setRecorder('off');
      toast.error(e instanceof RecordError ? e.message : 'No se pudo empezar a bajar en este ordenador.');
    }
  };

  /**
   * En el clic de «Buscar y Bajar». La primera vez en un ordenador del estudio baja el instalador de
   * EZY Descargas; mientras se abre, la canción va por donde se pueda. En los portales solo se ofrece.
   */
  const prepareComputer = (link: string) => {
    if (/soundcloud\.com/i.test(link) || helper.isReady()) return;
    if (helper.canInstall && !helper.isOffered()) {
      if (!window.location.pathname.startsWith('/portal')) helper.install();
    } else if (helper.state === 'none' && canRecord && platformReady.current === false) startRecorder();
  };

  const recordTask = useCallback(async (task: YtdlTask) => {
    const session = recorderRef.current;
    const request = task.request!;
    if (!session) return;
    patchTask(task.id, { status: 'downloading', progress: 0, message: undefined, local: true });
    try {
      let rec: Recording | null = null;
      const videos = [request.videoId!, ...(request.alternatives || [])];
      for (const [i, videoId] of videos.entries()) {
        let shown = -1;
        try {
          rec = await session.record(videoId, (now, total) => {
            if (Math.floor(now) === shown || !total) return;
            shown = Math.floor(now);
            patchTask(task.id, { progress: Math.min(96, (now / total) * 96) });
          });
          break;
        } catch (e) {
          if (!(e instanceof RecordError && e.kind === 'video') || i === videos.length - 1) throw e;
        }
      }
      patchTask(task.id, { progress: 98 });
      const name = `${safeName(task.title)}.${request.format || 'mp3'}`;
      const blob = await encodeRecording(rec!, request);
      localFiles.current.set(task.id, { blob, name });
      if (localFiles.current.size > KEEP_FILES) localFiles.current.delete(localFiles.current.keys().next().value!);
      await saveLocal(task.id, blob, name);
      patchTask(task.id, { status: 'completed', progress: 100 });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'No se pudo bajar en este ordenador.';
      // Sin permiso no hay nada roto: vuelve a la espera y se sigue con otro clic
      if (e instanceof RecordError && (e.kind === 'parado' || e.kind === 'permiso')) {
        patchTask(task.id, { status: 'waiting', progress: 0, local: false });
        if (e.kind === 'permiso') { toast.error(message); session.close(); }
      } else patchTask(task.id, { status: 'error', message });
    }
  }, [patchTask, saveLocal]);

  const nextToRecord = waiting[0];
  useEffect(() => {
    if (recorder !== 'on' || recording || !nextToRecord || helperReady) return;
    setRecording({ id: nextToRecord.id, title: nextToRecord.title });
    recordTask(nextToRecord).finally(() => setRecording(null));
  }, [recorder, recording, nextToRecord, recordTask, helperReady]);

  const busy = tasks.some(t => ['waiting', 'queued', 'downloading', 'analysing'].includes(t.status));
  useEffect(() => {
    if (recorder !== 'on' || busy) return;
    const timer = setTimeout(() => recorderRef.current?.close(), IDLE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [recorder, busy]);

  // Que el ordenador no se suspenda a mitad de una lista larga
  useEffect(() => {
    if (!helperReady || !busy || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    const hold = async () => {
      if (document.hidden || (lock && !lock.released)) return;
      lock = await navigator.wakeLock.request('screen').catch(() => null);
      if (over) lock?.release().catch(() => {});
    };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => { over = true; document.removeEventListener('visibilitychange', hold); lock?.release().catch(() => {}); };
  }, [helperReady, busy]);

  useEffect(() => {
    if (!recording) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [recording]);

  const handlePasteClipboard = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          setUrl(text.trim());
          if (errorMsg) setErrorMsg('');
        }
      }
    } catch (e) {
      console.warn('Clipboard read failed:', e);
    }
  };

  const options = () => ({ format: audioFormat, quality: audioQuality, normalize: normalizeVolume, trimSilence, ...(withoutPc.current && { sinPc: true }) });

  type TrackInput = { url: string; title: string; thumbnail?: string; platform?: string; artist?: string; track?: string; seconds?: number | null };

  /** Añade canciones a la lista y a la cola, en orden. */
  const addTracks = (tracks: TrackInput[]) => {
    const items = tracks.map(t => ({ id: newId(), track: t, body: { ...options(), url: t.url, title: t.title, thumbnail: t.thumbnail, artist: t.artist, track: t.track, seconds: t.seconds } }));
    setTasks(prev => [...items.map(({ id, track, body }): YtdlTask => ({
      id, url: track.url, title: track.title, thumbnail: track.thumbnail, platform: track.platform,
      format: body.format, quality: body.quality, status: 'queued', progress: 0, startTime: Date.now(), request: body,
    })), ...prev]);
    for (const { id, body } of items) enqueue(id, body);
  };

  const handleDownloadFullPlaylist = (tracks: PlaylistTrackItem[]) => {
    prepareComputer(tracks[0]?.url || '');
    setPlaylistPrompt(null);
    addTracks(tracks.map(t => ({
      url: t.url, title: t.title, thumbnail: t.thumbnail, artist: t.artist, track: t.trackName, seconds: t.seconds,
      platform: t.url.includes('spotify') ? 'spotify' : t.url.includes('soundcloud') ? 'soundcloud' : 'youtube',
    })));
  };

  const analyse = async (inputUrl: string) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch('/api/tools/ytdl/analyse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: inputUrl }) });
        const data = await res.json().catch(() => null);
        if (res.ok && data) return data;
        const message = data?.error === 'unauthorized' ? 'Tu sesión ha caducado. Recarga la página y vuelve a entrar.' : data?.error || 'No se pudo leer el enlace. Inténtalo de nuevo.';
        if (res.status < 500 || attempt >= 2) throw new DefinitiveError(message);
      } catch (e) {
        if (e instanceof DefinitiveError) throw e;
        if (attempt >= 2) throw new Error('No hay conexión con la plataforma. Comprueba tu internet.');
      }
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
  };

  const handleSubmit = async (targetUrlOverride?: string) => {
    const inputUrl = (targetUrlOverride || url).trim();
    if (!inputUrl) return;
    if (!targetUrlOverride) {
      setUrl('');
      prepareComputer(inputUrl);
    }

    const taskId = newId();
    setTasks(prev => [{
      id: taskId, url: inputUrl, title: 'Analizando enlace...', status: 'analysing', progress: 0,
      startTime: Date.now(), format: audioFormat, quality: audioQuality,
    }, ...prev]);

    try {
      const meta = await analyse(inputUrl);

      // Una lista, o una canción que pertenece a una lista: se pregunta qué bajar
      if (meta.playlist) {
        removeTask(taskId);
        setPlaylistPrompt({ type: meta.isPlaylistWithVideo ? 'video_with_playlist' : 'pure_playlist', singleVideo: meta.singleVideo, playlist: meta.playlist });
        return;
      }

      const songUrl = meta.resolvedUrl || inputUrl;
      const details = { title: meta.title || '', thumbnail: meta.thumbnail, platform: meta.platform || 'youtube', artist: meta.artist, track: meta.track, seconds: meta.seconds };
      if (namingMode === 'custom') {
        removeTask(taskId);
        setCustomTitleInput(details.title);
        setCustomConfirm({ url: songUrl, resolvedUrl: songUrl, ...details });
        return;
      }

      patchTask(taskId, { title: details.title || inputUrl, thumbnail: details.thumbnail, platform: details.platform });
      const { title, thumbnail, artist, track, seconds } = details;
      enqueue(taskId, { ...options(), url: songUrl, title, thumbnail, artist, track, seconds });
    } catch (e) {
      patchTask(taskId, { status: 'error', title: inputUrl, message: e instanceof Error ? e.message : 'No se pudo leer el enlace.' });
    }
  };

  const handleCustomConfirmDownload = () => {
    if (!customConfirm) return;
    const item = customConfirm;
    setCustomConfirm(null);
    addTracks([{ ...item, title: customTitleInput.trim() || item.title }]);
  };

  // Handle auto-start or initial URL passed via query parameters (e.g. from Dashboard quick downloader)
  const initialUrlHandledRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined' || initialUrlHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);

    // Returning from the Spotify OAuth flow (/api/spotify/callback)
    const spotifyResult = params.get('spotify');
    if (spotifyResult) {
      initialUrlHandledRef.current = true;
      if (spotifyResult === 'connected') {
        toast.success(`Spotify conectado${params.get('name') ? ` como ${params.get('name')}` : ''}. Ya puedes bajar playlists completas.`);
      } else {
        toast.error(params.get('reason') || 'No se pudo conectar Spotify');
      }
      window.history.replaceState({}, '', window.location.pathname);
      return;
    }

    const paramUrl = params.get('url') || params.get('link') || params.get('q');
    const autoStart = params.get('autostart') === 'true' || params.get('download') === 'true';

    if (paramUrl) {
      initialUrlHandledRef.current = true;
      setUrl(paramUrl);
      if (autoStart) {
        handleSubmit(paramUrl);
      }
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const getPlatformBadge = (platform?: string) => {
    if (!platform) return null;
    switch(platform.toLowerCase()) {
      case 'spotify':
        return (
          <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold text-[11px] bg-emerald-500/10 px-2 py-0.5 rounded-md">
            Spotify
          </span>
        );
      case 'soundcloud':
        return (
          <span className="inline-flex items-center gap-1 text-orange-400 font-semibold text-[11px] bg-orange-500/10 px-2 py-0.5 rounded-md">
            SoundCloud
          </span>
        );
      case 'youtube':
        return (
          <span className="inline-flex items-center gap-1 text-red-400 font-semibold text-[11px] bg-red-500/10 px-2 py-0.5 rounded-md">
            YouTube
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-text-secondary font-semibold text-[11px] bg-surface-elevated px-2 py-0.5 rounded-md capitalize">
            {platform}
          </span>
        );
    }
  };

  const retry = (task: YtdlTask) => {
    if (task.request) return enqueue(task.id, task.request);
    removeTask(task.id);
    handleSubmit(task.url);
  };

  const getStatusIcon = (task: YtdlTask) => {
    switch (task.status) {
      case 'queued': return <Clock className="w-5 h-5 text-text-secondary" />;
      case 'downloading': return <Download className="w-5 h-5 text-blue-500 animate-pulse" />;
      case 'waiting':
        return (
          <button type="button" title="Quitar de la espera" onClick={() => removeTask(task.id)} className="p-1.5 hover:bg-surface-elevated rounded-lg text-text-secondary transition-colors cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        );
      case 'completed':
        return (
          <button
            type="button"
            title={`Bajar ${(task.format || 'mp3').toUpperCase()} otra vez`}
            className="p-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 font-bold text-xs bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500"
            onClick={(e) => {
              e.stopPropagation();
              const file = localFiles.current.get(task.id);
              if (file) saveLocal(task.id, file.blob, file.name);
              else if (task.song && !isExpired(task.song)) saveSong(task.id, task.song);
              else retry(task);
            }}
          >
            <CheckCircle2 className="w-4 h-4" /> Bajar {(task.format || 'mp3').toUpperCase()}
          </button>
        );
      case 'error':
        return (
          <button
            type="button"
            title="Reintentar descarga"
            className="p-1.5 hover:bg-accent/10 rounded-lg text-accent transition-colors flex items-center gap-1 text-xs font-bold cursor-pointer"
            onClick={(e) => { e.stopPropagation(); retry(task); }}
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </button>
        );
      default: return <Loader2 className="w-5 h-5 text-accent animate-spin" />;
    }
  };

  const getStatusText = (task: YtdlTask) => {
    switch (task.status) {
      case 'queued': return 'En cola';
      case 'downloading':
        if (task.local) return task.progress >= 98 ? 'Convirtiendo...' : `Bajando en este ordenador... ${task.progress.toFixed(0)}%`;
        return `Descargando... ${task.progress.toFixed(0)}%`;
      case 'waiting':
        if (helperReady) return task.message || 'En espera';
        if (helper.state !== 'none') return 'Esperando a EZY Descargas';
        return canRecord ? (recorder !== 'on' ? 'Lista para bajar en este ordenador' : task.id === waiting[0]?.id ? 'La siguiente' : 'En cola') : 'En espera';
      case 'completed':
        return `${savedTo[task.id] ? `Guardado en ${savedTo[task.id]}` : 'Lista'} (${(task.format || audioFormat).toUpperCase()})${task.song?.motor === 'soundcloud' && task.platform !== 'soundcloud' ? ' · misma grabación, desde SoundCloud' : ''}`;
      case 'error': return task.message || 'Error en la descarga';
      default: return 'Analizando...';
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto py-8 sm:py-12 flex flex-col items-center gap-8 relative">
      <div className="absolute top-0 left-0 w-full h-64 bg-accent/5 blur-[100px] rounded-full pointer-events-none" />
      
      {/* Cabecera y Buscador con Opciones Flexibles */}
      <div className="max-w-2xl w-full z-10 text-center space-y-6 bg-surface border border-border/50 rounded-2xl p-6 sm:p-8 shadow-2xl">
        <div>
          <div className="w-12 h-12 sm:w-16 sm:h-16 bg-accent/10 border border-accent/20 rounded-2xl flex items-center justify-center mx-auto mb-4 sm:mb-6">
            <Play className="w-6 h-6 sm:w-8 sm:h-8 text-accent" />
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-text-primary mb-2 sm:mb-3">Mp3 Downloader</h2>
          <p className="text-sm sm:text-base text-text-secondary">Descarga canciones o listas completas de <strong className="text-text-primary">YouTube</strong>, <strong className="text-emerald-400">Spotify</strong> y <strong className="text-orange-400">SoundCloud</strong> con máxima flexibilidad.</p>
        </div>

        {/* Input Bar con Botón Pegar */}
        <div className="glass p-1.5 sm:p-2 rounded-2xl border border-border flex flex-col sm:flex-row items-stretch sm:items-center gap-2 focus-within:border-accent/50 focus-within:ring-1 focus-within:ring-accent/50 transition-all">
          <div className="flex-1 flex items-center min-w-0">
            <input 
              type="text" 
              placeholder="Pega enlaces de YouTube, Spotify o SoundCloud..."
              value={url}
              onChange={e => {
                setUrl(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              onKeyDown={e => e.key === 'Enter' && handleSubmit()}
              className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-text-primary px-3 sm:px-4 py-2 sm:py-3 text-sm sm:text-base placeholder:text-text-secondary/50"
            />
            <button
              type="button"
              onClick={handlePasteClipboard}
              title="Pegar desde el portapapeles"
              className="p-2 text-text-secondary hover:text-accent hover:bg-surface-elevated rounded-xl transition-all mr-1 cursor-pointer"
            >
              <ClipboardPaste className="w-5 h-5" />
            </button>
          </div>
          <Button 
            onClick={() => handleSubmit()}
            disabled={!url.trim()}
            className="rounded-xl px-4 sm:px-6 py-2 sm:py-3 font-bold shrink-0 whitespace-nowrap w-full sm:w-auto shadow-lg"
          >
            <Search className="w-4 h-4 mr-2" /> Buscar y Bajar
          </Button>
        </div>

        {/* Conexión con Spotify (playlists completas y Canciones que te gustan) */}
        {spotify?.configured && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 p-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 text-left">
            <div className="flex-1 min-w-0 text-xs sm:text-sm">
              {spotify.connected ? (
                <span className="text-text-secondary">
                  <strong className="text-emerald-400">Spotify conectado</strong> como {spotify.displayName}. Tus playlists se bajan completas.
                </span>
              ) : (
                <span className="text-text-secondary">
                  <strong className="text-emerald-400">Conecta Spotify</strong> para bajar tus playlists completas y tus canciones favoritas, sin límite de 100.
                </span>
              )}
            </div>
            {spotify.connected ? (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={openMyPlaylists}
                  className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Library className="w-3.5 h-3.5" /> Mis playlists
                </button>
                <button
                  type="button"
                  onClick={disconnectSpotify}
                  title="Desconectar Spotify"
                  className="p-1.5 text-text-secondary hover:text-danger hover:bg-surface-elevated rounded-lg transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={connectSpotify}
                className="shrink-0 px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black transition-colors cursor-pointer"
              >
                Conectar Spotify
              </button>
            )}
          </div>
        )}

        {/* BARRA DE CONFIGURACIÓN RÁPIDA (Formato, Calidad y Nomenclatura) */}
        <div className="pt-2 border-t border-border/40 space-y-4 text-left">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* 1. Selector de Formato */}
            <div className="bg-surface-elevated/50 p-3 rounded-xl border border-border/60">
              <label className="text-[11px] font-bold text-text-secondary uppercase tracking-wider block mb-1.5">Formato</label>
              <div className="grid grid-cols-4 gap-1">
                {(['mp3', 'wav', 'flac', 'm4a'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setAudioFormat(fmt)}
                    className={`py-1.5 text-xs font-bold rounded-lg uppercase transition-all cursor-pointer ${
                      audioFormat === fmt
                        ? 'bg-accent text-white shadow-sm'
                        : 'bg-surface hover:bg-surface-elevated text-text-secondary hover:text-text-primary border border-border/40'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Selector de Calidad (Bitrate) */}
            <div className="bg-surface-elevated/50 p-3 rounded-xl border border-border/60">
              <label className="text-[11px] font-bold text-text-secondary uppercase tracking-wider block mb-1.5">
                Calidad {audioFormat === 'wav' || audioFormat === 'flac' ? '(Sin pérdida)' : ''}
              </label>
              {audioFormat === 'wav' || audioFormat === 'flac' ? (
                <div className="py-1.5 px-2 bg-surface text-center rounded-lg text-xs font-bold text-emerald-400 border border-border/40">
                  {audioFormat === 'wav' ? '16-bit PCM Lossless' : '24-bit Hi-Fi FLAC'}
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-1">
                  {(['320', '256', '192', '128'] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setAudioQuality(q)}
                      className={`py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                        audioQuality === q
                          ? 'bg-accent text-white shadow-sm'
                          : 'bg-surface hover:bg-surface-elevated text-text-secondary hover:text-text-primary border border-border/40'
                      }`}
                    >
                      {q}k
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 3. Modo de Nomenclatura */}
            <div className="bg-surface-elevated/50 p-3 rounded-xl border border-border/60">
              <label className="text-[11px] font-bold text-text-secondary uppercase tracking-wider block mb-1.5">Nombre del Archivo</label>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => setNamingMode('auto')}
                  className={`py-1.5 px-2 text-xs font-bold rounded-lg flex items-center justify-center gap-1 transition-all cursor-pointer ${
                    namingMode === 'auto'
                      ? 'bg-accent text-white shadow-sm'
                      : 'bg-surface hover:bg-surface-elevated text-text-secondary hover:text-text-primary border border-border/40'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" /> Auto
                </button>
                <button
                  type="button"
                  onClick={() => setNamingMode('custom')}
                  className={`py-1.5 px-2 text-xs font-bold rounded-lg flex items-center justify-center gap-1 transition-all cursor-pointer ${
                    namingMode === 'custom'
                      ? 'bg-accent text-white shadow-sm'
                      : 'bg-surface hover:bg-surface-elevated text-text-secondary hover:text-text-primary border border-border/40'
                  }`}
                >
                  <Edit3 className="w-3.5 h-3.5" /> Editar
                </button>
              </div>
            </div>
          </div>

          {/* 4. Carpeta de destino (solo en esta sesión; al recargar vuelve a Descargas) */}
          {canPickFolder && (
            <div className="bg-surface-elevated/50 p-3 rounded-xl border border-border/60 flex items-center gap-3">
              <FolderOpen className="w-4 h-4 text-accent shrink-0" />
              <div className="flex-1 min-w-0">
                <span className="text-[11px] font-bold text-text-secondary uppercase tracking-wider block">Guardar en</span>
                <p className="text-xs font-bold text-text-primary truncate" title={saveDir ? `${saveDir.name} (hasta que recargues la página)` : 'Carpeta de descargas del navegador'}>
                  {saveDir ? saveDir.name : 'Descargas'}
                  {saveDir && <span className="font-medium text-text-secondary"> · hasta que recargues</span>}
                </p>
              </div>
              {saveDir && (
                <button
                  type="button"
                  onClick={() => changeSaveDir(null)}
                  title="Volver a Descargas"
                  className="p-1.5 text-text-secondary hover:text-text-primary hover:bg-surface rounded-lg transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={pickSaveDir}
                className="shrink-0 px-3 py-1.5 text-xs font-bold rounded-lg bg-surface hover:bg-surface-elevated text-text-secondary hover:text-text-primary border border-border/40 transition-all cursor-pointer"
              >
                Cambiar
              </button>
            </div>
          )}

          {/* AJUSTES AVANZADOS (Colapsables: Normalizar Volumen & Recortar Silencios) */}
          <div className="bg-surface-elevated/30 rounded-xl border border-border/40 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvancedSettings(!showAdvancedSettings)}
              className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-bold text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-accent" /> Procesamiento de Audio & DSP
              </span>
              {showAdvancedSettings ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showAdvancedSettings && (
              <div className="p-4 pt-1 border-t border-border/40 grid grid-cols-1 sm:grid-cols-2 gap-3 animate-in fade-in duration-150">
                {/* Toggle: Normalizar Volumen */}
                <label className="flex items-start gap-3 p-3 bg-surface rounded-xl border border-border/50 cursor-pointer hover:border-accent/40 transition-all">
                  <input
                    type="checkbox"
                    checked={normalizeVolume}
                    onChange={e => setNormalizeVolume(e.target.checked)}
                    className="mt-0.5 rounded border-border text-accent focus:ring-accent accent-accent w-4 h-4 cursor-pointer"
                  />
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-text-primary">
                      <Volume2 className="w-3.5 h-3.5 text-accent" /> Normalizar volumen
                    </div>
                    <p className="text-[11px] text-text-secondary mt-0.5 leading-tight">
                      Aplica loudness standard (EBU R128) para igualar el nivel sonoro entre canciones.
                    </p>
                  </div>
                </label>

                {/* Toggle: Recortar Silencios */}
                <label className="flex items-start gap-3 p-3 bg-surface rounded-xl border border-border/50 cursor-pointer hover:border-accent/40 transition-all">
                  <input
                    type="checkbox"
                    checked={trimSilence}
                    onChange={e => setTrimSilence(e.target.checked)}
                    className="mt-0.5 rounded border-border text-accent focus:ring-accent accent-accent w-4 h-4 cursor-pointer"
                  />
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-text-primary">
                      <Scissors className="w-3.5 h-3.5 text-accent" /> Recortar silencios
                    </div>
                    <p className="text-[11px] text-text-secondary mt-0.5 leading-tight">
                      Elimina pausas muertas al inicio y al final de los archivos descargados.
                    </p>
                  </div>
                </label>
              </div>
            )}
          </div>
        </div>

        {errorMsg && <p className="text-sm text-danger font-medium animate-in fade-in slide-in-from-top-2">{errorMsg}</p>}
      </div>

      {/* MODAL DE CONFIRMACIÓN Y EDICIÓN PERSONALIZADA (Custom Naming Modal) */}
      {customConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-surface border border-border rounded-2xl p-6 sm:p-8 max-w-lg w-full shadow-2xl relative space-y-6 animate-in zoom-in-95 duration-200">
            <button 
              type="button"
              onClick={() => setCustomConfirm(null)}
              className="absolute top-4 right-4 p-2 text-text-secondary hover:text-text-primary rounded-lg hover:bg-surface-elevated transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center shrink-0">
                <Edit3 className="w-6 h-6 text-accent" />
              </div>
              <div>
                <h3 className="text-lg sm:text-xl font-bold text-text-primary">Confirmar Descarga</h3>
                <p className="text-xs sm:text-sm text-text-secondary">Edita el nombre del archivo o ajusta las opciones antes de bajarlo.</p>
              </div>
            </div>

            <div className="space-y-4">
              {customConfirm.thumbnail && (
                <div className="relative rounded-xl overflow-hidden border border-border aspect-video max-h-44 w-full bg-surface-elevated flex items-center justify-center">
                  <img src={customConfirm.thumbnail} alt="" className="w-full h-full object-cover" />
                  <div className="absolute top-2 left-2">
                    {getPlatformBadge(customConfirm.platform)}
                  </div>
                </div>
              )}

              <div>
                <label className="text-xs font-bold text-text-secondary uppercase tracking-wider block mb-1.5">Nombre del Archivo</label>
                <input
                  type="text"
                  value={customTitleInput}
                  onChange={e => setCustomTitleInput(e.target.value)}
                  placeholder="Título de la canción..."
                  className="w-full bg-surface-elevated border border-border focus:border-accent focus:outline-none rounded-xl px-4 py-2.5 text-sm text-text-primary font-medium"
                />
              </div>

              <div className="p-3 bg-surface-elevated/50 rounded-xl border border-border/40 text-xs text-text-secondary flex items-center justify-between">
                <span>Formato de salida: <strong className="text-text-primary uppercase">{audioFormat}</strong></span>
                <span>Calidad: <strong className="text-text-primary">{audioFormat === 'wav' || audioFormat === 'flac' ? 'Lossless' : `${audioQuality} kbps`}</strong></span>
              </div>

              <div className="flex gap-3">
                <Button
                  onClick={handleCustomConfirmDownload}
                  className="flex-1 py-3 font-bold rounded-xl shadow-lg"
                >
                  <Download className="w-4 h-4 mr-2" /> Descargar {audioFormat.toUpperCase()}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setCustomConfirm(null)}
                  className="py-3 px-5 font-bold rounded-xl"
                >
                  Cancelar
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: MIS PLAYLISTS DE SPOTIFY */}
      {showMyPlaylists && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl relative gap-4 animate-in zoom-in-95 duration-200">
            <button
              type="button"
              onClick={() => setShowMyPlaylists(false)}
              className="absolute top-4 right-4 p-2 text-text-secondary hover:text-text-primary rounded-lg hover:bg-surface-elevated transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 pr-10">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                <Library className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-text-primary">Mis playlists de Spotify</h3>
                <p className="text-xs text-text-secondary">Elige una y se descarga completa.</p>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto -mx-2 px-2 space-y-1.5">
              {loadingMyPlaylists && (
                <div className="py-10 flex justify-center">
                  <Loader2 className="w-6 h-6 text-accent animate-spin" />
                </div>
              )}
              {!loadingMyPlaylists && myPlaylists?.length === 0 && (
                <p className="py-8 text-center text-sm text-text-secondary">No tienes playlists en Spotify.</p>
              )}
              {!loadingMyPlaylists && myPlaylists?.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    setShowMyPlaylists(false);
                    handleSubmit(pl.url);
                  }}
                  className="w-full text-left p-2 rounded-xl hover:bg-surface-elevated border border-transparent hover:border-border transition-all flex items-center gap-3 cursor-pointer"
                >
                  {pl.id === 'liked' ? (
                    <div className="w-11 h-11 rounded-lg bg-gradient-to-br from-indigo-600 to-emerald-400 flex items-center justify-center shrink-0">
                      <Heart className="w-5 h-5 text-white fill-white" />
                    </div>
                  ) : pl.thumbnail ? (
                    <img src={pl.thumbnail} alt="" className="w-11 h-11 rounded-lg object-cover shrink-0" />
                  ) : (
                    <div className="w-11 h-11 rounded-lg bg-surface-elevated flex items-center justify-center shrink-0">
                      <ListMusic className="w-5 h-5 text-text-secondary" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <h4 className="font-bold text-sm text-text-primary line-clamp-1">{pl.name}</h4>
                    <p className="text-xs text-text-secondary line-clamp-1">
                      {pl.trackCount != null ? `${pl.trackCount} canciones · ` : ''}
                      {pl.fullAccess ? pl.owner : `de ${pl.owner} · solo 100`}
                    </p>
                  </div>
                  {!pl.fullAccess && (
                    <span title="No es tuya: Spotify solo deja leer las primeras 100">
                      <Lock className="w-4 h-4 text-text-secondary/60 shrink-0" />
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL / DIALOG PARA LISTAS DE REPRODUCCIÓN */}
      {playlistPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-surface border border-border rounded-2xl p-6 sm:p-8 max-w-lg w-full shadow-2xl relative space-y-6 animate-in zoom-in-95 duration-200">
            <button 
              type="button"
              onClick={() => setPlaylistPrompt(null)}
              className="absolute top-4 right-4 p-2 text-text-secondary hover:text-text-primary rounded-lg hover:bg-surface-elevated transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center shrink-0">
                <ListMusic className="w-6 h-6 text-accent" />
              </div>
              <div>
                <h3 className="text-lg sm:text-xl font-bold text-text-primary">
                  {playlistPrompt.type === 'pure_playlist' ? 'Lista de Reproducción Detectada' : '¿Qué deseas descargar?'}
                </h3>
                <p className="text-xs sm:text-sm text-text-secondary">
                  {playlistPrompt.type === 'pure_playlist'
                    ? `Se encontraron ${playlistPrompt.playlist.trackCount} canciones en esta lista.`
                    : 'El enlace incluye una canción específica y pertenece a una lista.'}
                </p>
              </div>
            </div>

            {/* CASO: VIDEO DENTRO DE UNA PLAYLIST (ELECCIÓN INTELIGENTE) */}
            {playlistPrompt.type === 'video_with_playlist' && playlistPrompt.singleVideo && (
              <div className="space-y-3">
                {/* Opción A: Solo el vídeo individual */}
                <button
                  type="button"
                  onClick={() => {
                    const sv = playlistPrompt.singleVideo!;
                    setPlaylistPrompt(null);
                    addTracks([{ url: sv.resolvedUrl, title: sv.title, thumbnail: sv.thumbnail, platform: sv.platform }]);
                  }}
                  className="w-full text-left p-4 rounded-xl border-2 border-accent/40 bg-accent/5 hover:bg-accent/10 hover:border-accent transition-all flex items-center gap-4 group cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-lg bg-accent/20 flex items-center justify-center shrink-0 text-accent group-hover:scale-105 transition-transform">
                    <Music className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="text-[11px] font-bold text-accent uppercase tracking-wider block">Opción Recomendada</span>
                    <h4 className="font-bold text-sm text-text-primary line-clamp-1">{playlistPrompt.singleVideo.title}</h4>
                    <p className="text-xs text-text-secondary">Descargar únicamente esta canción ({audioFormat.toUpperCase()})</p>
                  </div>
                  <Check className="w-5 h-5 text-accent shrink-0" />
                </button>

                {/* Opción B: Toda la lista de reproducción */}
                <button
                  type="button"
                  onClick={() => handleDownloadFullPlaylist(playlistPrompt.playlist.tracks)}
                  className="w-full text-left p-4 rounded-xl border border-border/80 bg-surface-elevated/40 hover:bg-surface-elevated hover:border-border transition-all flex items-center gap-4 group cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-lg bg-surface-elevated flex items-center justify-center shrink-0 text-text-secondary group-hover:scale-105 transition-transform">
                    <ListMusic className="w-5 h-5 text-text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="text-[11px] font-bold text-text-secondary uppercase tracking-wider block">Lista Completa</span>
                    <h4 className="font-bold text-sm text-text-primary line-clamp-1">{playlistPrompt.playlist.title}</h4>
                    <p className="text-xs text-text-secondary">Descargar las {playlistPrompt.playlist.trackCount} canciones en {audioFormat.toUpperCase()}</p>
                  </div>
                  <Download className="w-5 h-5 text-text-secondary shrink-0" />
                </button>
              </div>
            )}

            {/* CASO: PURE PLAYLIST */}
            {playlistPrompt.type === 'pure_playlist' && (
              <div className="space-y-4">
                <div className="p-4 bg-surface-elevated rounded-xl border border-border flex items-center gap-3">
                  {playlistPrompt.playlist.thumbnail ? (
                    <img src={playlistPrompt.playlist.thumbnail} alt="" className="w-12 h-12 rounded-lg object-cover" />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-surface flex items-center justify-center">
                      <ListMusic className="w-6 h-6 text-accent" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <h4 className="font-bold text-sm sm:text-base text-text-primary line-clamp-1">{playlistPrompt.playlist.title}</h4>
                    <p className="text-xs text-text-secondary">{playlistPrompt.playlist.trackCount} canciones listas para descargar ({audioFormat.toUpperCase()})</p>
                  </div>
                </div>

                {playlistPrompt.playlist.isTruncated && (
                  <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-text-secondary space-y-2">
                    <p className="flex items-start gap-2">
                      <TriangleAlert className="w-4 h-4 text-amber-400 shrink-0 mt-px" />
                      <span>
                        <strong className="text-amber-400">Spotify solo deja leer las primeras 100 canciones de esta lista.</strong>{' '}
                        {playlistPrompt.playlist.limitReason === 'not_owner'
                          ? 'Es de otra persona, y Spotify solo da la lista completa de las playlists que son tuyas.'
                          : 'Si es tuya, conecta Spotify y se bajará entera.'}
                      </span>
                    </p>
                    <p className="pl-6">
                      <strong className="text-text-primary">Para bajarla entera:</strong> en Spotify abre la playlist → pulsa{' '}
                      <kbd className="px-1 rounded bg-surface border border-border">Ctrl</kbd>+<kbd className="px-1 rounded bg-surface border border-border">A</kbd>{' '}
                      → clic derecho → <em>Añadir a playlist → Nueva playlist</em>. Ya es tuya: elígela en <em>Mis playlists</em>.
                      O copia todas con <kbd className="px-1 rounded bg-surface border border-border">Ctrl</kbd>+<kbd className="px-1 rounded bg-surface border border-border">C</kbd>{' '}
                      y pégalas en el buscador.
                    </p>
                    {playlistPrompt.playlist.limitReason === 'connect' && spotify?.configured && !spotify.connected && (
                      <div className="pl-6">
                        <button
                          type="button"
                          onClick={connectSpotify}
                          className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black transition-colors cursor-pointer"
                        >
                          Conectar Spotify
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex gap-3">
                  <Button
                    onClick={() => handleDownloadFullPlaylist(playlistPrompt.playlist.tracks)}
                    className="flex-1 py-3 font-bold rounded-xl"
                  >
                    <Download className="w-4 h-4 mr-2" /> Descargar {playlistPrompt.playlist.trackCount} canciones
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setPlaylistPrompt(null)}
                    className="py-3 px-5 font-bold rounded-xl"
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lista de Tareas */}
      {tasks.length > 0 && (
        <div className="w-full max-w-3xl flex flex-col gap-3 z-10 animate-in fade-in">
          <div className="flex items-center justify-between mb-2 px-1">
            <h3 className="text-lg font-bold text-text-primary">Centro de Descargas</h3>
            <span className="text-sm font-medium text-text-secondary bg-surface-elevated px-3 py-1 rounded-full">
              {tasks.filter(t => ['queued', 'downloading', 'analysing'].includes(t.status)).length} activas{hasWaiting && ` · ${waiting.length} en espera`}
            </span>
          </div>
          
          {recorder !== 'off' ? (
            <div className="rounded-xl border border-accent/30 bg-accent/5 p-4 flex flex-col sm:flex-row gap-4 sm:items-center">
              {/* El reproductor de YouTube tiene que estar a la vista: no se tapa ni se esconde */}
              <div ref={playerRef} className="w-full sm:w-64 aspect-video rounded-lg overflow-hidden bg-black shrink-0" />
              <div className="flex-1 min-w-0 text-sm text-text-secondary space-y-2">
                <p className="font-bold text-text-primary line-clamp-2">
                  {recorder === 'asking' ? 'Pulsa «Permitir» en el aviso del navegador' : recording ? `Bajando «${recording.title}»` : busy ? 'Preparando la siguiente...' : 'Todo bajado'}
                </p>
                <p>
                  {recorder === 'asking'
                    ? 'Solo se comparte esta pestaña contigo mismo, para guardar su sonido. No sale de tu ordenador.'
                    : 'Cada canción tarda lo que dura y no se oye. Puedes usar otras pestañas y programas, pero deja esta abierta.'}
                  {recording && waiting.length > 0 && ` ${waiting.length === 1 ? 'Queda 1' : `Quedan ${waiting.length}`} detrás.`}
                </p>
                {recorder === 'on' && (
                  <button type="button" onClick={() => recorderRef.current?.close()} className="text-xs font-bold text-text-secondary hover:text-danger transition-colors cursor-pointer">
                    {busy ? 'Parar' : 'Dejar de compartir'}
                  </button>
                )}
              </div>
            </div>
          ) : helper.state === 'installing' || helper.state === 'preparing' ? (
            <div className="rounded-xl border border-accent/30 bg-accent/5 p-4 text-sm text-text-secondary space-y-3">
              {helper.state === 'preparing' ? (
                <p className="font-bold text-text-primary flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin text-accent" /> Preparando este ordenador... {helper.percent}%</p>
              ) : (
                <>
                  <p className="font-bold text-text-primary">Un último paso, solo esta vez en este ordenador</p>
                  <ol className="list-decimal pl-5 space-y-1">
                    <li>{helper.blocked
                      ? <strong className="text-danger">El navegador tiene bloqueado el permiso. Pulsa el icono a la izquierda de la dirección y activa el acceso a aplicaciones de este dispositivo.</strong>
                      : 'Si el navegador pide acceder a aplicaciones de este dispositivo, pulsa «Permitir».'}</li>
                    <li>Abre «{INSTALLER_NAME.replace('.cmd', '')}» en las descargas del navegador y pulsa «Ejecutar» (en Windows 11 puede salir «Más información» y luego «Ejecutar de todas formas»).</li>
                  </ol>
                  <p>Las canciones empiezan solas, y a partir de ahora se bajan en segundos sin hacer nada más.</p>
                  <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-bold">
                    <button type="button" onClick={helper.install} className="text-accent hover:underline cursor-pointer">Bajar el archivo otra vez</button>
                    <button type="button" onClick={helper.postpone} className="hover:text-text-primary transition-colors cursor-pointer">Ahora no</button>
                  </div>
                </>
              )}
            </div>
          ) : hasWaiting && !helperReady && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 flex flex-col sm:flex-row gap-3 sm:items-center text-sm">
              {helper.canInstall ? (
                <>
                  <p className="flex-1 text-text-secondary">
                    <strong className="text-text-primary">Para bajar en segundos, prepara este ordenador una vez.</strong>{' '}
                    Se baja un archivo pequeño: ábrelo y ya está.
                    {canRecord && <>{' '}<button type="button" onClick={startRecorder} className="underline hover:text-text-primary cursor-pointer">Sin instalar nada</button>, cada canción tarda lo que dura.</>}
                  </p>
                  <Button onClick={helper.install} className="rounded-xl px-5 py-2.5 font-bold shrink-0">
                    <Download className="w-4 h-4 mr-2" /> Preparar
                  </Button>
                </>
              ) : canRecord ? (
                <>
                  <p className="flex-1 text-text-secondary">
                    <strong className="text-text-primary">{waiting.length === 1 ? '1 canción se baja' : `${waiting.length} canciones se bajan`} desde este ordenador.</strong>{' '}
                    El navegador te pedirá compartir esta pestaña: pulsa «Permitir».
                  </p>
                  <Button onClick={startRecorder} className="rounded-xl px-5 py-2.5 font-bold shrink-0">
                    <Download className="w-4 h-4 mr-2" /> Bajar ahora
                  </Button>
                </>
              ) : (
                <p className="text-text-secondary">
                  <strong className="text-text-primary">Este navegador no puede bajar canciones de YouTube.</strong>{' '}
                  Abre la plataforma en Chrome o Edge de un ordenador y se bajan ahí mismo. Aquí se quedan en espera.
                </p>
              )}
            </div>
          )}

          {tasks.map(task => (
            <div key={task.id} className="glass bg-surface/50 p-3 sm:p-4 rounded-xl flex items-center gap-4 border border-border/50 relative overflow-hidden transition-all duration-300">
              {/* Barra de progreso de fondo */}
              {(task.status === 'downloading' || task.status === 'completed') && (
                <div 
                  className={`absolute left-0 top-0 bottom-0 opacity-10 transition-all duration-300 ${task.status === 'completed' ? 'bg-emerald-500 w-full' : 'bg-accent'}`}
                  style={{ width: task.status !== 'completed' ? `${task.progress}%` : undefined }}
                />
              )}
              
              {task.thumbnail ? (
                <img src={task.thumbnail} alt="thumbnail" className="w-12 h-12 sm:w-14 sm:h-14 object-cover rounded-lg border border-border/50 z-10 shadow-md" />
              ) : (
                <div className="w-12 h-12 sm:w-14 sm:h-14 bg-surface-elevated flex items-center justify-center rounded-lg z-10 shadow-md">
                  <Music className="w-5 h-5 sm:w-6 sm:h-6 text-text-secondary" />
                </div>
              )}
              
              <div className="flex-1 min-w-0 z-10">
                <h4 className="font-bold text-sm sm:text-base text-text-primary line-clamp-1">{task.title}</h4>
                <div className="flex items-center gap-2 mt-1 text-[11px] sm:text-xs font-medium">
                  {getPlatformBadge(task.platform)}
                  <span className="inline-flex items-center text-[10px] font-bold text-text-secondary bg-surface-elevated px-1.5 py-0.5 rounded uppercase">
                    {task.format || audioFormat}
                  </span>
                  <span className="text-text-secondary/50">•</span>
                  <span className={`${task.status === 'error' ? 'text-danger' : (task.status === 'completed' ? 'text-emerald-500' : task.status === 'waiting' ? 'text-amber-500' : 'text-accent')}`}>
                    {getStatusText(task)}
                  </span>
                </div>
              </div>

              <div className="pl-3 sm:pl-4 border-l border-border/50 z-10 flex flex-col items-center justify-center">
                {getStatusIcon(task)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
