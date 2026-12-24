import { cleanVideoTitle, parseDuration, rankCandidates, type Song } from './match';

/** Lo que se lee de YouTube sin descargar nada: búsqueda, datos de un vídeo y listas. */

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
};
const CLIENT = { clientName: 'WEB', clientVersion: '2.20240301.00.00', hl: 'es', gl: 'ES' };
const PAGE_SIZE_LIMIT = 50; // páginas de una lista (100 vídeos cada una)

export interface Video {
  videoId: string;
  title: string;
  author: string;
  seconds: number | null;
  thumbnail: string;
}

export const videoUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const thumb = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
/* eslint-disable @typescript-eslint/no-explicit-any -- YouTube no publica el formato de estas respuestas */
const runs = (t: any): string => t?.simpleText || t?.content || t?.runs?.map((r: any) => r.text).join('') || '';

/** Recorre la respuesta y saca los vídeos en orden, en cualquiera de los formatos que usa YouTube. */
export function collectVideos(data: unknown): Video[] {
  const found = new Map<string, Video>();
  const add = (videoId: any, title: string, author: string, length?: string) => {
    if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId) || found.has(videoId) || !title) return;
    found.set(videoId, { videoId, title, author, seconds: parseDuration(length), thumbnail: thumb(videoId) });
  };
  const walk = (o: any) => {
    if (!o || typeof o !== 'object') return;
    const v = o.videoRenderer || o.playlistVideoRenderer;
    if (v) add(v.videoId, runs(v.title), runs(v.ownerText) || runs(v.shortBylineText) || runs(v.longBylineText), runs(v.lengthText));
    const l = o.lockupViewModel;
    if (l && (!l.contentType || /VIDEO/.test(l.contentType))) {
      const meta = l.metadata?.lockupMetadataViewModel;
      const length = JSON.stringify(l.contentImage || {}).match(/"text":"(\d+(?::\d{2})+)"/)?.[1];
      add(l.contentId, runs(meta?.title), runs(meta?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text), length);
    }
    for (const value of Object.values(o)) walk(value);
  };
  walk(data);
  return [...found.values()];
}

async function innertube(endpoint: 'browse' | 'search', body: object): Promise<any> {
  const res = await fetch(`https://www.youtube.com/youtubei/v1/${endpoint}`, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: CLIENT }, ...body }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`YouTube respondió ${res.status}`);
  return res.json();
}

export async function searchVideos(query: string): Promise<Video[]> {
  try {
    const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    const data = res.ok ? (await res.text()).match(/var ytInitialData = (\{[\s\S]+?\});<\/script>/)?.[1] : null;
    const videos = data ? collectVideos(JSON.parse(data)) : [];
    if (videos.length) return videos;
  } catch (e) {
    console.warn('[ytdl/youtube] búsqueda por página:', (e as Error)?.message);
  }
  return innertube('search', { query }).then(collectVideos, () => []);
}

/** Vídeos que parecen esa canción, del mejor al peor. */
export async function findSongOnYouTube(song: Song): Promise<Video[]> {
  const base = `${song.artist.split(',')[0]} ${song.track}`.trim();
  // La segunda búsqueda trae las versiones de solo audio, que duran lo mismo que en Spotify
  const lists = await Promise.all([searchVideos(base), searchVideos(`${base} audio`)]);
  const unique = new Map(lists.flat().map((v) => [v.videoId, v]));
  return rankCandidates(song, [...unique.values()]);
}

/** Título y canal; null si el vídeo no existe o es privado. */
export async function videoInfo(videoId: string): Promise<Omit<Video, 'seconds'> | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl(videoId))}&format=json`, { headers: HEADERS, signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const json = await res.json();
        return { videoId, title: json.title || '', author: json.author_name || '', thumbnail: json.thumbnail_url || thumb(videoId) };
      }
      if (res.status < 500 && res.status !== 429) return null;
    } catch {}
  }
  return null;
}

export interface PlaylistInfo {
  id: string;
  title: string;
  trackCount: number;
  thumbnail?: string;
  tracks: { videoId: string; url: string; title: string; thumbnail: string; seconds: number | null }[];
}

/** Las mezclas automáticas de YouTube no son listas de verdad: no tienen final. */
export const isRadioOrMix = (listId: string) => /^(RD|UL|TL)/.test(listId);

/** Lista completa, página a página (YouTube las da de 100 en 100). */
export async function fetchYouTubePlaylist(listId: string): Promise<PlaylistInfo | null> {
  let data: any;
  try {
    data = await innertube('browse', { browseId: `VL${listId}` });
  } catch {
    return null;
  }
  const title: string = data.metadata?.playlistMetadataRenderer?.title || data.header?.pageHeaderRenderer?.pageTitle || 'Lista de YouTube';
  const videos = new Map(collectVideos(data).map((v) => [v.videoId, v]));
  for (let page = 1; page < PAGE_SIZE_LIMIT; page++) {
    const token = JSON.stringify(data).match(/"continuationCommand":\{"token":"([^"]+)"/)?.[1];
    if (!token || videos.size < 100) break;
    try {
      data = await innertube('browse', { continuation: token });
    } catch {
      break;
    }
    const before = videos.size;
    for (const v of collectVideos(data)) if (!videos.has(v.videoId)) videos.set(v.videoId, v);
    if (videos.size === before) break;
  }
  if (!videos.size) return null;
  const tracks = [...videos.values()].map((v) => ({ videoId: v.videoId, url: videoUrl(v.videoId), title: cleanVideoTitle(v.title, v.author), thumbnail: v.thumbnail, seconds: v.seconds }));
  return { id: listId, title, trackCount: tracks.length, thumbnail: tracks[0].thumbnail, tracks };
}
