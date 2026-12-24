/** Entiende lo que se pega en el descargador: enlaces (también cortos o con texto alrededor) o el nombre de una canción. */

export type Link =
  | { kind: 'youtube'; url: string; videoId: string | null; listId: string | null }
  | { kind: 'spotify'; url: string }
  | { kind: 'soundcloud'; url: string }
  | { kind: 'other'; url: string }
  | { kind: 'search'; query: string };

const VIDEO_ID = /^[\w-]{11}$/;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const isHost = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Primer enlace dentro de un texto; el móvil suele compartir «Mira esto https://…». */
function findUrl(text: string): URL | null {
  const raw = text.match(/https?:\/\/[^\s<>"']+/i)?.[0]
    ?? text.match(/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be|spotify\.com|spotify\.link|soundcloud\.com)\/[^\s<>"']+/i)?.[0];
  if (!raw) return null;
  try {
    return new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
}

export function getYouTubeVideoId(input: string): string | null {
  const url = findUrl(input);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  let id: string | null | undefined = null;
  if (isHost(host, 'youtu.be')) id = parts[0];
  else if (isHost(host, 'youtube.com') || isHost(host, 'youtube-nocookie.com')) {
    id = url.searchParams.get('v') ?? (['shorts', 'live', 'embed', 'v'].includes(parts[0]) ? parts[1] : null);
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

export function parseLink(input: string): Link {
  const text = input.trim();
  const uri = text.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{22})/);
  if (uri) return { kind: 'spotify', url: `https://open.spotify.com/${uri[1]}/${uri[2]}` };

  const url = findUrl(text);
  if (!url) return { kind: 'search', query: text };
  const host = url.hostname.toLowerCase();
  if (['youtube.com', 'youtu.be', 'youtube-nocookie.com'].some((d) => isHost(host, d))) {
    return { kind: 'youtube', url: url.href, videoId: getYouTubeVideoId(url.href), listId: url.searchParams.get('list') };
  }
  if (isHost(host, 'spotify.com') || isHost(host, 'spotify.link')) return { kind: 'spotify', url: url.href };
  if (isHost(host, 'soundcloud.com')) return { kind: 'soundcloud', url: url.href };
  return { kind: 'other', url: url.href };
}

const SHORT_HOSTS = ['spotify.link', 'on.soundcloud.com', 'spotify.app.link'];

/** Los enlaces cortos de compartir (spotify.link, on.soundcloud.com) se cambian por el de verdad. */
export async function expandLink(link: Link): Promise<Link> {
  if (link.kind !== 'spotify' && link.kind !== 'soundcloud') return link;
  if (!SHORT_HOSTS.includes(new URL(link.url).hostname.toLowerCase())) return link;
  const res = await fetch(link.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10_000) });
  const direct = parseLink(res.url);
  if (direct.kind === link.kind && !SHORT_HOSTS.includes(new URL(direct.url).hostname.toLowerCase())) return direct;
  // spotify.link responde a veces con una página que lleva el enlace dentro
  const inside = (await res.text()).match(/https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:track|album|playlist)\/[A-Za-z0-9]{22}/)?.[0];
  return inside ? { kind: 'spotify', url: inside } : link;
}
