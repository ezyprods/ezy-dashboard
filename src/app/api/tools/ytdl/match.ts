/** Decide si un resultado de búsqueda es la misma canción que se ha pedido. */

export interface Song {
  artist: string;
  track: string;
  seconds: number | null;
}

export interface Candidate {
  title: string;
  author: string;
  seconds: number | null;
}

export function normalize(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s-\s.*\b(remaster(ed)?|version|versión|mono|stereo|single|radio edit)\b.*$/, ' ')
    .replace(/\b(feat|ft)\b\.?\s.*$/, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Palabras que convierten una canción en otra distinta. */
const VERSIONS = [
  'remix', 'live', 'directo', 'vivo', 'acoustic', 'acustico', 'instrumental', 'karaoke', 'cover', 'reaction', 'reaccion',
  'nightcore', 'sped up', 'speed up', 'slowed', '8d', 'extended', 'mashup', 'tutorial', 'bass boosted', 'acapella', 'type beat', 'edit',
  'demo', 'teaser', 'trailer', 'preview', 'snippet', 'making of', 'behind the scenes', 'en el estudio', 'session', 'sesion',
  'version', 'piano', 'strings', 'orchestral',
];

function versionsIn(s: string): Set<string> {
  const text = ` ${s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/radio edit/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return new Set(VERSIONS.filter((v) => text.includes(` ${v} `)));
}

function versionGap(song: Song, c: Candidate): number {
  const wanted = versionsIn(song.track);
  const got = versionsIn(c.title);
  return [...wanted].filter((v) => !got.has(v)).length + [...got].filter((v) => !wanted.has(v)).length;
}

/** Parte de las palabras del título pedido que están en el candidato (0-1). */
function trackOverlap(song: Song, c: Candidate): number {
  const wanted = normalize(song.track) || normalize(song.track.replace(/[()[\]]/g, ' '));
  const title = ` ${normalize(c.title.replace(/[()[\]]/g, ' '))} `;
  if (!wanted) return 0;
  if (title.includes(` ${wanted} `)) return 1;
  const words = wanted.split(' ');
  return words.filter((w) => title.includes(` ${w} `)).length / words.length;
}

function artistScore(song: Song, c: Candidate): number {
  const names = song.artist.split(/,|&| x /i).map(normalize).filter(Boolean);
  if (!names.length) return 1;
  const where = ` ${normalize(c.title.replace(/[()[\]]/g, ' '))} ${normalize(c.author)} `;
  const joined = where.replace(/ /g, '');
  const has = (n: string) => where.includes(` ${n} `) || (n.length > 3 && joined.includes(n.replace(/ /g, '')));
  return has(names[0]) ? 2 : names.slice(1).some(has) ? 1 : 0;
}

/** Palabras que no cambian la canción. */
const HARMLESS = new Set(['official', 'oficial', 'audio', 'video', 'lyrics', 'lyric', 'letra', 'feat', 'ft', 'featuring', 'with', 'prod', 'by', 'explicit', 'hq', 'hd', 'mp3', 'm4a', 'visualizer', 'visualiser', 'con', 'music', 'musical', '4k']);

const wordsOf = (s: string) => (s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);

/** ¿La subió el propio artista? Su canal, o el que YouTube le crea («Artista - Topic»). */
function byTheArtist(song: Song, c: Candidate): boolean {
  const id = (name: string) => wordsOf(name.replace(/ - topic$/i, '')).join('').replace(/(vevo|official|oficial)$/, '');
  const artists = new Set([song.artist, ...song.artist.split(/,|&| x /i)].map(id).filter(Boolean));
  // Las colaboraciones firman juntas: «Justice y The Weeknd»
  return [c.author, ...c.author.split(/,|&| y | and /i)].some((name) => artists.has(id(name)));
}

/** Palabras del título que no son de la canción («reacción», «así se hizo», el nombre de otro…). */
function extraWords(song: Song, c: Candidate): number {
  const known = new Set([...wordsOf(song.track), ...wordsOf(song.artist), ...wordsOf(c.author)]);
  return wordsOf(c.title).filter((w) => !known.has(w) && !HARMLESS.has(w)).length;
}

export function scoreCandidate(song: Song, c: Candidate): number {
  let score = 3 * trackOverlap(song, c) + artistScore(song, c) - 2 * versionGap(song, c);
  if (song.seconds && c.seconds) {
    const gap = Math.abs(song.seconds - c.seconds);
    score += gap <= 2 ? 3 : gap <= 5 ? 2 : gap <= 12 ? 1 : gap <= 45 ? -1 : -4;
  }
  // Sin esto ganaban versiones y vídeos ajenos que duran lo mismo
  const own = byTheArtist(song, c);
  if (own) score += 1.5;
  if (own && (/ - topic$/i.test(c.author) || /official audio|audio oficial/i.test(c.title))) score += 0.5;
  score -= Math.min(1, 0.25 * extraWords(song, c));
  return score;
}

/** Candidatos que de verdad parecen la canción, del mejor al peor. */
export function rankCandidates<T extends Candidate>(song: Song, list: T[]): T[] {
  return list
    .map((c, i) => ({ c, score: scoreCandidate(song, c) - i * 0.01 }))
    .filter(({ c, score }) => trackOverlap(song, c) >= 0.5 && score >= 2)
    .sort((a, b) => b.score - a.score)
    .map(({ c }) => c);
}

/**
 * Misma grabación: título, artista, versión y duración (±2 s), firmada por el propio artista y sin
 * una palabra de más en el título. Es la exigencia para cambiar de plataforma sin preguntar.
 *
 * Medido con 200 canciones: sin las dos últimas condiciones, más de la mitad de las «iguales» eran
 * remixes, versiones aceleradas o imitaciones con la misma duración («Numb (SRY4U FLIP)»).
 */
export function isSameRecording(song: Song, c: Candidate): boolean {
  if (!song.artist || !song.seconds || !c.seconds || Math.abs(song.seconds - c.seconds) > 2) return false;
  if (trackOverlap(song, c) !== 1 || versionGap(song, c) !== 0) return false;
  const main = wordsOf(song.artist.split(/,|&| x /i)[0]).join(' ');
  if (wordsOf(c.author.split(/,|&| x /i)[0]).join(' ') !== main) return false;
  return extraWords(song, c) === 0;
}

export function parseDuration(text?: string | null): number | null {
  if (!text || !/^\d+(:\d{1,2})+$/.test(text)) return null;
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

const JUNK = /\s*[([](?:official|oficial|video|vídeo|audio|visuali[sz]er|lyrics?|letra|music video|full mixtape|4k|hd|1080p|prod\.?|dir\.?)[^)\]]*[)\]]/gi;

/** «Artista - Canción» legible a partir del título y el canal de un vídeo. */
export function cleanVideoTitle(title: string, author: string): string {
  const channel = author.replace(/ - topic$/i, '').replace(/vevo$/i, '').trim();
  const clean = title.replace(JUNK, '').replace(/\s*\|\s*(vevo|official.*)$/i, '').replace(/–|—/g, '-').replace(/\s+/g, ' ').trim() || title;
  if (/ - /.test(clean) || !channel || clean.toLowerCase().includes(channel.toLowerCase())) return clean;
  return `${channel} - ${clean}`;
}

export function splitTitle(title: string): { artist: string; track: string } {
  const at = title.indexOf(' - ');
  return at > 0 ? { artist: title.slice(0, at).trim(), track: title.slice(at + 3).trim() } : { artist: '', track: title.trim() };
}
