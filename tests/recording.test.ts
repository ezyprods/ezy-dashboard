import { describe, expect, it } from 'vitest';
import { clockWatch, cutPoints } from '@/lib/browserRecorder';
import { RATE, encodeRecording, measureLoudness, restoreGain, soundLimits, wavHeader, type Recording } from '@/lib/recordingEncoder';

/** `seconds` de tono a 997 Hz en los dos canales, con silencio delante y detrás. */
function tone(level: number, seconds: number, lead = 0, tail = 0): Recording {
  const frames = Math.round((lead + seconds + tail) * RATE);
  const pcm = new Float32Array(frames * 2);
  for (let i = Math.round(lead * RATE); i < Math.round((lead + seconds) * RATE); i++) {
    pcm[i * 2] = pcm[i * 2 + 1] = level * Math.sin((2 * Math.PI * 997 * i) / RATE);
  }
  return { pcm: new Blob([pcm]), startFrame: 0, endFrame: frames, peak: level };
}

describe('recortar lo grabado a la canción', () => {
  it('empieza donde empieza el sonido, si el reloj de YouTube va algo tarde', () => {
    const { startFrame, endFrame } = cutPoints({ frames: 100 * RATE, offset: 2, firstSound: 1.8 * RATE, duration: 60 });
    expect(startFrame).toBe(Math.round(1.8 * RATE));
    expect(endFrame - startFrame).toBe(Math.ceil(60.1 * RATE));
  });

  it('deja fuera el anuncio que sonara antes', () => {
    expect(cutPoints({ frames: 100 * RATE, offset: 16, firstSound: RATE, duration: 60 }).startFrame).toBe(16 * RATE);
  });

  it('respeta el silencio inicial de la canción', () => {
    expect(cutPoints({ frames: 100 * RATE, offset: 2, firstSound: 5 * RATE, duration: 60 }).startFrame).toBe(2 * RATE);
  });

  it('nunca se sale de lo grabado', () => {
    expect(cutPoints({ frames: 10 * RATE, offset: 1, firstSound: RATE, duration: 60 }).endFrame).toBe(10 * RATE);
    expect(cutPoints({ frames: 90 * RATE, offset: -0.2, firstSound: 0, duration: 60 }).startFrame).toBe(0);
  });
});

describe('detectar huecos en la grabación', () => {
  const feed = (gaps: number[]) => { const clock = clockWatch(); return { ok: gaps.map((g) => clock.add(g)), clock }; };
  const steady = (n: number, at = 0.47) => Array.from({ length: n }, (_, i) => at + (i % 3) * 0.004);

  it('da por buena una canción normal, aunque el ordenador se atasque un instante', () => {
    const { ok, clock } = feed([...steady(200), 0.31, 0.33, ...steady(200)]);
    expect(ok.every(Boolean)).toBe(true);
    expect(clock.start).toBeCloseTo(0.474, 2);
  });

  it('avisa si falta o sobra un trozo de más de una décima', () => {
    expect(feed([...steady(200), ...steady(30, 0.65)]).ok.includes(false)).toBe(true);
    expect(feed([...steady(200), ...steady(30, 0.3)]).ok.includes(false)).toBe(true);
  });

  it('aguanta que los relojes se separen poco a poco en una mezcla de dos horas', () => {
    const chunks = Math.round((2 * 3600 * RATE) / 4096);
    expect(feed(Array.from({ length: chunks }, (_, i) => 0.47 + (0.4 * i) / chunks)).ok.every(Boolean)).toBe(true);
  });
});

describe('volumen', () => {
  it('devuelve el que YouTube quita, con límite para las canciones flojas', () => {
    expect(restoreGain(0.49) * 0.49).toBeCloseTo(0.98);
    expect(restoreGain(0.05)).toBe(2.6);
    expect(restoreGain(0)).toBe(1);
  });

  it('mide el volumen percibido como manda la norma (tono de -20 dB en estéreo = -20 LUFS)', async () => {
    expect(await measureLoudness(tone(0.1, 4))).toBeCloseTo(-20, 1);
    expect(await measureLoudness(tone(0.1, 4, 0, 6))).toBeCloseTo(-20, 0); // el silencio no cuenta
    expect(await measureLoudness(tone(0, 2))).toBeNull();
  });

  it('normaliza a -16 LUFS sin pasarse del pico', async () => {
    const wav = new Int16Array(await (await encodeRecording(tone(0.1, 3), { format: 'wav', normalize: true })).arrayBuffer(), 44);
    expect(Math.max(...wav.slice(0, RATE)) / 32767).toBeCloseTo(0.1 * 10 ** (4 / 20), 2);
    const quiet = new Int16Array(await (await encodeRecording({ ...tone(0.1, 3), peak: 0.8 }, { format: 'wav', normalize: true })).arrayBuffer(), 44);
    expect(Math.max(...quiet.slice(0, RATE)) / 32767).toBeCloseTo(0.105, 2);
  });
});

describe('archivo final', () => {
  it('quita solo el silencio de los extremos', async () => {
    const [start, end] = await soundLimits(tone(0.4, 2, 1, 3), 1);
    expect(start / RATE).toBeCloseTo(0.95, 2);
    expect(end / RATE).toBeCloseTo(3.3, 2);
  });

  it('escribe un WAV correcto', async () => {
    const view = new DataView(wavHeader(RATE));
    expect(view.getUint32(40, true)).toBe(RATE * 4);
    expect(view.getUint32(24, true)).toBe(RATE);
    expect((await encodeRecording(tone(0.4, 1), { format: 'wav' })).size).toBe(44 + RATE * 4);
  });

  it('hace un MP3 a la calidad pedida', async () => {
    const mp3 = await encodeRecording(tone(0.4, 5), { format: 'mp3', quality: '128' });
    expect(mp3.type).toBe('audio/mpeg');
    expect(mp3.size / 5 / 125).toBeGreaterThan(126);
    expect(mp3.size / 5 / 125).toBeLessThan(131);
  });
});
