import { NextResponse } from 'next/server';
import { requireStudioOrPortalTool } from '@/lib/routeAuth';
import { getSpotifyUser } from '@/lib/spotify';
import { SongError } from '../errors';
import { expandLink, parseLink } from '../links';
import { cleanVideoTitle } from '../match';
import { resolveSoundCloud, songTitle } from '../soundcloud';
import { buildPastedSpotifyTracks, extractSpotifyTrackIds, fetchSpotifyPlaylist, getSpotifyTrack, isSpotifyPlaylistOrAlbum } from '../spotify_playlist';
import { fetchYouTubePlaylist, isRadioOrMix, searchVideos, videoInfo, videoUrl } from '../youtube';

export const maxDuration = 60;

interface ListInfo {
  id: string;
  title: string;
  thumbnail?: string;
  tracks: unknown[];
  isTruncated?: boolean;
  limitReason?: string | null;
}

const listResponse = (platform: string, list: ListInfo) =>
  NextResponse.json({ isPlaylist: true, platform, playlist: { ...list, trackCount: list.tracks.length } });

const youTubeSong = (v: { videoId: string; title: string; author: string; thumbnail: string }, seconds: number | null = null) => ({
  platform: 'youtube', title: cleanVideoTitle(v.title, v.author), thumbnail: v.thumbnail, resolvedUrl: videoUrl(v.videoId), seconds,
});

/** Mira qué es lo pegado: una canción (datos para bajarla) o una lista (todas sus canciones). */
export async function POST(req: Request) {
  const denied = await requireStudioOrPortalTool('downloader');
  if (denied) return denied;
  try {
    const { url } = await req.json();
    if (typeof url !== 'string' || !url.trim()) return NextResponse.json({ error: 'Pega un enlace o escribe el nombre de una canción.' }, { status: 400 });

    // Varias canciones de Spotify pegadas de golpe (Ctrl+A → Ctrl+C dentro de una lista)
    const pasted = extractSpotifyTrackIds(url);
    if (pasted.length > 1) {
      return listResponse('spotify', { id: `pasted-${Date.now()}`, title: `${pasted.length} canciones pegadas de Spotify`, thumbnail: '', tracks: buildPastedSpotifyTracks(pasted) });
    }

    const link = await expandLink(parseLink(url));

    if (link.kind === 'spotify') {
      if (isSpotifyPlaylistOrAlbum(link.url)) {
        const { playlist, error } = await fetchSpotifyPlaylist(link.url, await getSpotifyUser());
        if (!playlist?.tracks.length) return NextResponse.json({ error: error || 'No se pudieron leer las canciones de esta lista. Comprueba que sea pública.' }, { status: 400 });
        return listResponse('spotify', { ...playlist, isTruncated: playlist.isTruncated ?? false, limitReason: playlist.limitReason ?? null });
      }
      return NextResponse.json({ platform: 'spotify', resolvedUrl: link.url, ...(await getSpotifyTrack(link.url)) });
    }

    if (link.kind === 'soundcloud') {
      const found = await resolveSoundCloud(link.url);
      if (found?.track) {
        const t = found.track;
        return NextResponse.json({ platform: 'soundcloud', title: songTitle(t.artist, t.title), artist: t.artist, track: t.title, seconds: t.seconds, thumbnail: t.thumbnail, resolvedUrl: t.url });
      }
      if (found?.set) {
        return listResponse('soundcloud', {
          ...found.set,
          tracks: found.set.tracks.map((t) => ({ videoId: '', url: t.url, title: songTitle(t.artist, t.title), artist: t.artist, trackName: t.title, thumbnail: t.thumbnail || found.set!.thumbnail, seconds: t.seconds })),
        });
      }
      return NextResponse.json({ error: 'No se pudo abrir este enlace de SoundCloud. Comprueba que sea público.' }, { status: 400 });
    }

    if (link.kind === 'youtube') {
      const list = link.listId && !isRadioOrMix(link.listId) ? await fetchYouTubePlaylist(link.listId) : null;
      if (!link.videoId) {
        if (list) return listResponse('youtube', list);
        return NextResponse.json({ error: 'No se pudo abrir este enlace de YouTube. Comprueba que sea un vídeo o una lista pública.' }, { status: 400 });
      }
      const info = await videoInfo(link.videoId);
      const song = info ? youTubeSong(info) : { platform: 'youtube', title: `YouTube ${link.videoId}`, thumbnail: `https://i.ytimg.com/vi/${link.videoId}/hqdefault.jpg`, resolvedUrl: videoUrl(link.videoId), seconds: null };
      return NextResponse.json({ ...song, ...(list && list.tracks.length > 1 ? { isPlaylistWithVideo: true, playlist: list, singleVideo: song } : {}) });
    }

    if (link.kind === 'search') {
      const [first] = await searchVideos(link.query);
      if (!first) return NextResponse.json({ error: `No he encontrado «${link.query}» en YouTube.` }, { status: 404 });
      return NextResponse.json(youTubeSong(first, first.seconds));
    }

    return NextResponse.json({ platform: 'other', title: 'Audio', thumbnail: '', resolvedUrl: link.url, seconds: null });
  } catch (e) {
    console.error('[ytdl/analyse]', e);
    const known = e instanceof SongError;
    return NextResponse.json({ error: known ? e.message : 'No se pudo leer el enlace. Inténtalo de nuevo.' }, { status: known ? 400 : 502 });
  }
}
