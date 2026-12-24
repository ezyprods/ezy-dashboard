import { afterEach, describe, expect, it, vi } from 'vitest';
import { isBotCheck, permanentReason } from '@/app/api/tools/ytdl/errors';
import { expandLink, getYouTubeVideoId, parseLink } from '@/app/api/tools/ytdl/links';
import { cleanVideoTitle, isSameRecording, normalize, parseDuration, rankCandidates } from '@/app/api/tools/ytdl/match';
import { soundRange } from '@/app/api/tools/ytdl/processor';
import { collectVideos } from '@/app/api/tools/ytdl/youtube';
import { DefinitiveError, readSongStream } from '@/lib/songDownload';

describe('enlaces', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abc123',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://m.youtube.com/watch?app=desktop&v=dQw4w9WgXcQ&t=10s',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVM',
    'https://www.youtube.com/live/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'youtube.com/watch?v=dQw4w9WgXcQ',
    'Mira esto https://youtu.be/dQw4w9WgXcQ temazo',
  ])('saca el vídeo de %s', (url) => {
    expect(getYouTubeVideoId(url)).toBe('dQw4w9WgXcQ');
    expect(parseLink(url)).toMatchObject({ kind: 'youtube', videoId: 'dQw4w9WgXcQ' });
  });

  it('distingue plataformas, listas y nombres de canción', () => {
    expect(parseLink('https://www.youtube.com/playlist?list=PL123')).toMatchObject({ kind: 'youtube', videoId: null, listId: 'PL123' });
    expect(parseLink('https://open.spotify.com/intl-es/track/4cOdK2wGLETKBW3PvgPWqT?si=x').kind).toBe('spotify');
    expect(parseLink('spotify:track:4cOdK2wGLETKBW3PvgPWqT')).toEqual({ kind: 'spotify', url: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT' });
    expect(parseLink('https://on.soundcloud.com/AbCd').kind).toBe('soundcloud');
    expect(parseLink('quevedo columbia')).toEqual({ kind: 'search', query: 'quevedo columbia' });
  });

  it('no confunde dominios que solo contienen el nombre', () => {
    expect(parseLink('https://youtube.com.malo.net/watch?v=dQw4w9WgXcQ').kind).toBe('other');
    expect(getYouTubeVideoId('https://notyoutube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });
});

describe('emparejar canciones', () => {
  const columbia = { artist: 'Quevedo', track: 'Columbia', seconds: 186 };
  const v = (id: string, title: string, author: string, seconds: number | null) => ({ id, title, author, seconds });

  it('prefiere la versión que dura lo mismo que en Spotify', () => {
    const best = rankCandidates(columbia, [
      v('clip', 'Columbia - Quevedo (Video Oficial)', 'Quevedo', 206),
      v('making', 'Así se hizo: COLUMBIA de QUEVEDO', 'KIDDO', 1157),
      v('audio', 'Quevedo - Columbia', 'LatinHype', 187),
    ]);
    expect(best[0].id).toBe('audio');
    expect(best.map((b) => b.id)).not.toContain('making');
  });

  it('no da por buena otra canción, un remix ni un karaoke', () => {
    expect(rankCandidates(columbia, [v('x', 'Quevedo - Punto G', 'Quevedo', 186)])).toEqual([]);
    const [first] = rankCandidates(columbia, [v('r', 'Quevedo - Columbia (Remix)', 'DJ', 186), v('k', 'Columbia Quevedo KARAOKE', 'K', 186), v('ok', 'Quevedo - Columbia', 'Quevedo', 187)]);
    expect(first.id).toBe('ok');
  });

  it('funciona con títulos que no usan el alfabeto latino', () => {
    expect(normalize('夜に駆ける')).not.toBe('');
    expect(rankCandidates({ artist: 'YOASOBI', track: '夜に駆ける', seconds: 261 }, [v('a', 'YOASOBI「夜に駆ける」 Official Music Video', 'Ayase / YOASOBI', 262)])).toHaveLength(1);
  });

  it('solo cambia de plataforma con la misma grabación', () => {
    expect(isSameRecording(columbia, { title: 'Columbia', author: 'Quevedo', seconds: 187 })).toBe(true);
    expect(isSameRecording(columbia, { title: 'Columbia', author: 'Quevedo', seconds: 206 })).toBe(false);
    expect(isSameRecording(columbia, { title: 'Columbia (sped up)', author: 'Quevedo', seconds: 186 })).toBe(false);
    expect(isSameRecording({ ...columbia, seconds: null }, { title: 'Columbia', author: 'Quevedo', seconds: 186 })).toBe(false);
  });

  it.each([
    ['Linkin Park', 'Numb', 188, 'Linkin Park - Numb (SRY4U FLIP)', 'LINKIN PARK, SRY4U', 189],
    ['Evanescence', 'Bring Me To Life', 236, 'SAIYAN MENTALITY V1 Bring Me To Life - Evanescence X Goku', 'Jonas', 234],
    ['Coldplay', 'Yellow', 267, 'Coldplay - Yellow (danzen Hard Techno Bootleg)', 'danzen_dj', 266],
    ['Emilia', 'BODYPAINTING', 153, 'bodypainting x paparazzi', 'Emilia, Lady Gaga', 152],
    ['Red Hot Chili Peppers', 'Californication', 330, 'Californication', 'Red Hot Chili Peppers Experience', 328],
    ['Maluma, Shakira', 'AGUA', 191, 'Maluma - Agua de Jamaica', 'Music 7/7', 191],
  ])('no confunde %s - %s con otra versión de la misma duración', (artist, track, seconds, title, author, length) => {
    expect(isSameRecording({ artist, track, seconds }, { title, author, seconds: length })).toBe(false);
  });

  it('acepta la canción subida por su artista', () => {
    expect(isSameRecording({ artist: 'Flo Rida, T-Pain', track: 'Low (feat. T-Pain)', seconds: 231 }, { title: 'Low (feat T-Pain)', author: 'Flo Rida', seconds: 231 })).toBe(true);
    expect(isSameRecording({ artist: 'Ñengo Flow', track: 'Baby Lover', seconds: 195 }, { title: 'Baby Lover (Official Audio)', author: 'Nengo Flow', seconds: 195 })).toBe(true);
  });

  it('limpia títulos sin comerse letras', () => {
    expect(cleanVideoTitle('Hello Baby (Video Oficial)', 'AmoryOdio')).toBe('AmoryOdio - Hello Baby');
    expect(cleanVideoTitle('Quevedo - Columbia (Official Audio)', 'Quevedo')).toBe('Quevedo - Columbia');
    expect(parseDuration('3:07')).toBe(187);
    expect(parseDuration('1:02:03')).toBe(3723);
    expect(parseDuration('EN DIRECTO')).toBeNull();
  });
});

describe('elegir el vídeo de una canción de Spotify', () => {
  const v = (videoId: string, title: string, author: string, seconds: number) => ({ videoId, title, author, seconds });
  const best = (artist: string, track: string, seconds: number, list: ReturnType<typeof v>[]) => rankCandidates({ artist, track, seconds }, list)[0]?.videoId;

  it('prefiere la subida del artista a la de un canal de letras o a la versión de otro', () => {
    expect(best('ADÉLA', 'Nicole Kidman', 181, [v('ajena', 'ADÉLA - Nicole Kidman (Lyrics)', 'Lost Panda', 181), v('suya', 'Nicole Kidman', 'ADÉLA', 182)])).toBe('suya');
    expect(best('Lucho RK', 'AIRE', 141, [v('ajena', 'AIRE (Lucho RK)', 'Cheb Ai - Topic', 141), v('suya', 'Lucho RK - AIRE', 'Lucho RK', 143)])).toBe('suya');
    expect(best('mvrk, Quevedo', 'Otro Hotel', 177, [v('ajena', 'Así hicieron Quevedo y MVRK «Otro Hotel» en el estudio', '7qvdlpgc7', 177), v('suya', 'Otro Hotel', 'mvrk - Topic', 177)])).toBe('suya');
  });

  it('reconoce el canal de una colaboración', () => {
    expect(best('Justice, The Weeknd', 'My Only Vice (feat. The Weeknd)', 300, [v('ajena', 'Justice - My Only Vice ft. The Weeknd', 'LatinHype', 300), v('suya', 'Justice & The Weeknd - My Only Vice [Official Audio]', 'Justice y The Weeknd', 300)])).toBe('suya');
  });

  it('no cambia la canción por otra versión, aunque la suba el artista', () => {
    expect(best('Ashe', 'Stop The Wedding!', 199, [v('buena', 'Ashe - Stop The Wedding!', 'LatinHype', 200), v('maqueta', 'Ashe - Stop The Wedding! (Original Piano Demo)', 'Ashe', 199)])).toBe('buena');
    expect(best('Taylor Swift', 'Patient Zero', 226, [v('buena', 'Taylor Swift - Patient Zero (Official Audio)', ' Too Much Music', 226), v('piano', 'Patient Zero (Piano Version)', 'Taylor Swift', 227)])).toBe('buena');
  });
});

describe('respuestas de YouTube', () => {
  it('lee los dos formatos y no repite vídeos', () => {
    const videos = collectVideos({ a: [
      { videoRenderer: { videoId: 'aaaaaaaaaaa', title: { runs: [{ text: 'Uno' }] }, ownerText: { runs: [{ text: 'Canal' }] }, lengthText: { simpleText: '3:07' } } },
      { lockupViewModel: { contentId: 'bbbbbbbbbbb', contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', metadata: { lockupMetadataViewModel: { title: { content: 'Dos' } } }, contentImage: { x: [{ text: '4:00' }] } } },
      { lockupViewModel: { contentId: 'PLlista12345', contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST', metadata: { lockupMetadataViewModel: { title: { content: 'Lista' } } } } },
      { videoRenderer: { videoId: 'aaaaaaaaaaa', title: { runs: [{ text: 'Uno' }] } } },
    ] });
    expect(videos.map((x) => [x.videoId, x.title, x.seconds])).toEqual([['aaaaaaaaaaa', 'Uno', 187], ['bbbbbbbbbbb', 'Dos', 240]]);
  });

  it('separa lo que se arregla esperando de lo que no', () => {
    const bot = 'ERROR: [youtube] x: Sign in to confirm you’re not a bot. This helps protect our community.';
    expect(isBotCheck(bot)).toBe(true);
    expect(permanentReason(bot)).toBeNull();
    expect(permanentReason('Private video. Sign in if you have been granted access')).toMatch(/privado/);
    expect(permanentReason('Sign in to confirm your age')).toMatch(/edad/);
    expect(permanentReason('ERROR: [youtube] aaaaaaaaaaa: This video is unavailable')).toMatch(/ya no existe/);
    expect(permanentReason('Unable to connect to proxy')).toBeNull();
  });
});

describe('respuesta del servidor', () => {
  const stream = (...parts: string[]) => new ReadableStream<Uint8Array>({
    start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); },
  });

  it('une líneas partidas y devuelve la canción', async () => {
    const steps: number[] = [];
    const out = await readSongStream(stream('{"tipo":"progreso","prog', 'reso":20}\n{"tipo":"listo","id":"1",', '"enlace":"u"}\n'), (p) => steps.push(p.progreso));
    expect(steps).toEqual([20]);
    expect(out).toMatchObject({ tipo: 'listo', song: { id: '1', enlace: 'u' } });
  });

  it('distingue espera, error definitivo y corte de conexión', async () => {
    await expect(readSongStream(stream('{"tipo":"espera","videoId":"v"}\n'))).resolves.toMatchObject({ tipo: 'espera' });
    await expect(readSongStream(stream('{"tipo":"error","error":"no","definitivo":true}\n'))).rejects.toBeInstanceOf(DefinitiveError);
    await expect(readSongStream(stream('{"tipo":"progreso","progreso":5}\n'))).rejects.toThrow(/conexión/);
  });
});

describe('enlaces cortos de compartir', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (url: string, body = '') => vi.stubGlobal('fetch', vi.fn(async () => ({ url, text: async () => body })));

  it('sigue on.soundcloud.com y spotify.link hasta la canción', async () => {
    answer('https://soundcloud.com/artista/cancion?utm_source=x');
    expect(await expandLink(parseLink('https://on.soundcloud.com/AbCd'))).toMatchObject({ kind: 'soundcloud', url: expect.stringContaining('soundcloud.com/artista/cancion') });
    answer('https://spotify.link/xyz', '<a href="https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=1">');
    expect(await expandLink(parseLink('https://spotify.link/xyz'))).toEqual({ kind: 'spotify', url: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT' });
  });
});

describe('quitar silencios', () => {
  const log = (...marks: string[]) => ['  Duration: 00:00:10.00, start: 0.0', ...marks].join('\n');

  it('quita principio y final, nunca los de en medio', () => {
    expect(soundRange(log('silence_start: 0', 'silence_end: 3 | x', 'silence_start: 4', 'silence_end: 5 | x', 'silence_start: 7', 'silence_end: 10 | x'))).toEqual({ start: 2.95, end: 7.3 });
    expect(soundRange(log('silence_start: 4', 'silence_end: 5 | x'))).toBeNull();
    expect(soundRange(log('silence_start: 7'))).toEqual({ start: 0, end: 7.3 });
  });

  it('no deja vacío un audio en silencio ni toca uno sin silencios', () => {
    expect(soundRange(log('silence_start: 0', 'silence_end: 10 | x'))).toBeNull();
    expect(soundRange(log())).toBeNull();
  });
});
