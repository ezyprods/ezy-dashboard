import { isSameRecording, type Song } from './match';

/** Lo que se lee de SoundCloud: una canción, una lista entera o una búsqueda. */

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
};
const API = 'https://api-v2.soundcloud.com';

interface RawTrack {
  id: number;
  title?: string;
  permalink_url?: string;
  full_duration?: number;
  duration?: number;
  policy?: string;
  artwork_url?: string | null;
  user?: { username?: string; avatar_url?: string };
  publisher_metadata?: { artist?: string } | null;
  media?: { transcodings?: { snipped?: boolean; format?: { protocol?: string } }[] };
}

export interface SoundCloudTrack {
  url: string;
  title: string;
  artist: string;
  /** Duración real, también si SoundCloud solo deja oír 30 segundos. */
  seconds: number | null;
  thumbnail: string;
  /** false: solo hay un fragmento o está protegida; hay que buscarla en otro sitio. */
  complete: boolean;
}

let client: { id: string; at: number } | null = null;

async function clientId(fresh = false): Promise<string> {
  if (!fresh && client && Date.now() - client.at < 30 * 60_000) return client.id;
  const res = await fetch('https://soundcloud.com/', { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  const id = (await res.text()).match(/"apiClient",\s*"data":\s*\{\s*"id":\s*"([^"]+)"/)?.[1];
  if (!id) throw new Error('SoundCloud no responde ahora mismo');
  client = { id, at: Date.now() };
  return id;
}

async function api<T>(path: string, params: Record<string, string>): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    const query = new URLSearchParams({ ...params, client_id: await clientId(attempt > 0) });
    const res = await fetch(`${API}${path}?${query}`, { headers: HEADERS, signal: AbortSignal.timeout(12_000) });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    // La clave pública de la web caduca: se pide otra y se repite
    if (attempt >= 2) throw new Error(`SoundCloud respondió ${res.status}`);
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}

function toTrack(t: RawTrack): SoundCloudTrack | null {
  if (!t.title || !t.permalink_url) return null;
  const open = (t.media?.transcodings || []).some((x) => !x.snipped && !/encrypted/.test(x.format?.protocol || ''));
  return {
    url: t.permalink_url,
    title: t.title,
    artist: t.publisher_metadata?.artist || t.user?.username || '',
    seconds: t.full_duration || t.duration ? Math.round((t.full_duration || t.duration)! / 1000) : null,
    thumbnail: (t.artwork_url || t.user?.avatar_url || '').replace('-large.', '-t300x300.'),
    complete: open && t.policy !== 'SNIP' && t.policy !== 'BLOCK',
  };
}

export const songTitle = (artist: string, title: string) =>
  artist && !title.toLowerCase().includes(artist.toLowerCase()) ? `${artist} - ${title}` : title;

export interface SoundCloudSet {
  id: string;
  title: string;
  thumbnail: string;
  tracks: SoundCloudTrack[];
}

/** Lee un enlace de SoundCloud; null si no existe o es privado. */
export async function resolveSoundCloud(url: string): Promise<{ track?: SoundCloudTrack; set?: SoundCloudSet } | null> {
  const data = await api<RawTrack & { kind: string; tracks?: RawTrack[] }>('/resolve', { url: url.split('?')[0].split('#')[0] })
    // Las canciones privadas compartidas llevan su clave en la dirección (?s=…)
    ?? await api<RawTrack & { kind: string; tracks?: RawTrack[] }>('/resolve', { url });
  if (!data) return null;
  if (data.kind === 'track') {
    const track = toTrack(data);
    return track ? { track } : null;
  }
  if (!Array.isArray(data.tracks)) return null;

  // De una lista solo vienen completas las primeras; del resto llega el id y hay que pedirlas
  const full = new Map(data.tracks.filter((t) => t.title).map((t) => [t.id, t]));
  const missing = data.tracks.filter((t) => !t.title).map((t) => t.id);
  const batches = Array.from({ length: Math.ceil(missing.length / 50) }, (_, i) => missing.slice(i * 50, i * 50 + 50));
  for (let i = 0; i < batches.length; i += 4) {
    const pages = await Promise.all(batches.slice(i, i + 4).map((ids) => api<RawTrack[]>('/tracks', { ids: ids.join(',') })));
    for (const t of pages.flat()) if (t) full.set(t.id, t);
  }
  const tracks = data.tracks.map((t) => full.get(t.id)).map((t) => (t ? toTrack(t) : null)).filter((t): t is SoundCloudTrack => !!t);
  if (!tracks.length) return null;
  return { set: { id: String(data.id), title: data.title || 'Lista de SoundCloud', thumbnail: data.artwork_url || tracks[0].thumbnail, tracks } };
}

/** La misma grabación en SoundCloud, entera; null si no hay una coincidencia segura. */
export async function findSameSongOnSoundCloud(song: Song): Promise<SoundCloudTrack | null> {
  const res = await api<{ collection?: RawTrack[] }>('/search/tracks', { q: `${song.artist.split(',')[0]} ${song.track}`, limit: '20' });
  const tracks = (res?.collection || []).map(toTrack).filter((t): t is SoundCloudTrack => !!t?.complete);
  return tracks.find((t) => isSameRecording(song, { title: t.title, author: t.artist, seconds: t.seconds })) || null;
}
