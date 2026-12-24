/**
 * Dos finales posibles cuando una canción no sale a la primera:
 *  - WaitingError: ahora no se puede, pero se podrá sola (YouTube no se la da al servidor).
 *    El navegador la graba él mismo (src/lib/browserRecorder.ts) o la recoge cuando esté.
 *  - SongError: no se va a poder por mucho que se insista (vídeo borrado, privado…).
 */

export type WaitReason = 'pc-apagado' | 'limite' | 'trabajando';

export const WAIT_MESSAGES: Record<WaitReason, string> = {
  'pc-apagado': 'YouTube no se la da a la plataforma: la baja tu navegador.',
  limite: 'YouTube está limitando las descargas: la baja tu navegador.',
  trabajando: 'El PC del estudio sigue con ella: es larga o hay cola.',
};

export class WaitingError extends Error {
  /** Otros vídeos de la misma canción, por si ese no se puede reproducir fuera de YouTube. */
  alternatives: string[] = [];
  constructor(public reason: WaitReason, public videoId: string) {
    super(WAIT_MESSAGES[reason]);
  }
}

export class SongError extends Error {}

const PERMANENT: [RegExp, string][] = [
  [/private video|vídeo privado/i, 'Este vídeo es privado.'],
  [/confirm your age|age.restricted/i, 'YouTube pide confirmar la edad para este vídeo y no deja bajarlo.'],
  [/members.only|join this channel/i, 'Este vídeo es solo para miembros del canal.'],
  [/not (made this video )?available in your country|geo.?restrict/i, 'Este vídeo no está disponible en España.'],
  [/unsupported url|is not a valid url/i, 'No sé descargar de esta página. Pega un enlace de YouTube, Spotify o SoundCloud.'],
  [/drm protected/i, 'Esta canción está protegida contra descarga.'],
  [/live event|premieres in|is live|está en directo/i, 'Es un directo o un estreno: podrás bajarlo cuando termine.'],
  [/video (is )?(unavailable|not available)|has been removed|no longer available|account.*terminated|does not exist|http error 404/i, 'Este vídeo ya no existe o no está disponible.'],
  [/verificacion/i, 'YouTube no deja bajar este vídeo. Prueba con otra subida de la misma canción.'],
];

/** Mensaje para el usuario si el fallo no tiene arreglo insistiendo; null si merece la pena repetir. */
export const permanentReason = (raw: string): string | null => PERMANENT.find(([re]) => re.test(raw))?.[1] ?? null;

/** YouTube pide demostrar que no eres un robot: no se intenta esquivar, se espera o se busca en otro sitio. */
export const isBotCheck = (raw: string) => /confirm you.{1,8}re not a bot|http error 429|too many requests/i.test(raw);
