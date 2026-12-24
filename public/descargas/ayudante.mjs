// EZY Descargas: baja canciones de YouTube en el ordenador de quien usa la web, en segundos.
//
// La web no puede bajarlas (YouTube solo entrega el archivo a programas en conexiones normales), así
// que se lo pide a este programa, que escucha en 127.0.0.1 y solo atiende a esa web. No guarda
// contraseñas ni toca Drive ni Vercel: baja, convierte y deja la canción en Descargas.
//
// Lo instala «EZY Descargas.cmd» en %LOCALAPPDATA%\EZY Descargas. Arranca con Windows, sin ventana, y
// se actualiza solo: este mismo archivo, desde la web; yt-dlp, desde su página oficial.
// Se quita desde «Aplicaciones instaladas» de Windows.  Registro: registro.log, en su carpeta.
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

/** Lo que entiende la web (src/lib/localHelper.ts): se sube si cambia la forma de hablarse. */
const API = 1;
const WEB = process.env.EZY_WEB || 'https://ezyprods-dashboard.vercel.app';
const PORT = Number(process.env.EZY_PUERTO) || 47833;
const NAME = 'EZY Descargas';

const SELF = fileURLToPath(import.meta.url);
const DIR = path.dirname(SELF);
const LOG = path.join(DIR, 'registro.log');
const TMP = path.join(DIR, 'temporal');
const PREVIOUS = path.join(DIR, 'ayudante.anterior.mjs');
const REJECTED = path.join(DIR, 'version-mala.txt');
const FFMPEG = path.join(DIR, 'ffmpeg.exe');
const FFMPEG_URL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-win32-x64.gz';
const FFMPEG_SHA = '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77';
const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases';

// Códigos de salida: hay versión nueva, volver a abrir; hay otra copia abierta, esperar a que se cierre
const UPDATED = 75;
const TAKEN = 76;
const HOUR = 3_600_000;
const AT_ONCE = 4;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (data) => createHash('sha256').update(data).digest('hex');
const log = (...a) => {
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1e6) fs.truncateSync(LOG);
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${a.join(' ')}\n`);
  } catch {}
};

const run = (cmd, args, { timeout = 60_000, onLine, onStart } = {}) => new Promise((resolve, reject) => {
  const proc = spawn(cmd, args, { windowsHide: true, cwd: DIR });
  onStart?.(proc);
  let out = '';
  let err = '';
  let late = false;
  const timer = setTimeout(() => { late = true; killTree(proc); }, timeout);
  proc.stdout.setEncoding('utf8').on('data', (d) => { out += d; if (onLine) for (const l of d.split(/[\r\n]+/)) if (l) onLine(l); });
  proc.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-200_000); });
  proc.on('error', (e) => { clearTimeout(timer); reject(e); });
  proc.on('close', (code) => {
    clearTimeout(timer);
    if (code === 0) return resolve({ out, err });
    reject(new Error(late ? 'Tardó demasiado' : err.split('\n').filter((l) => l.includes('ERROR')).pop()?.trim() || err.trim().slice(-300) || `código ${code}`));
  });
});
/** yt-dlp abre otros programas: hay que cerrar toda la familia. */
const killTree = (proc) => { if (proc?.pid && proc.exitCode === null) execFile('taskkill', ['/pid', String(proc.pid), '/t', '/f'], { windowsHide: true }, () => {}); };

const reg = (...args) => run('reg', args).then((r) => r.out);
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EZY Descargas';
const SHORTCUT = path.join(process.env.APPDATA || '', 'Microsoft\\Windows\\Start Menu\\Programs\\Startup', `${NAME}.lnk`);

const mode = process.argv[2];
if (mode === '--instalar') await install();
else if (mode === '--quitar') await uninstall();
else if (mode === '--vigilar') await watch();
else if (mode === '--trabajo') await work();
else launch();

// ── Instalar, arrancar y quitar ──

/** Abre el programa sin ventana y suelta la consola. */
function launch() {
  spawn(process.execPath, [SELF, '--vigilar'], { cwd: DIR, detached: true, windowsHide: true, stdio: 'ignore' }).unref();
}

async function install() {
  // Acceso directo en Inicio, minimizado: al encender el ordenador no se ve nada
  const script = '$l = (New-Object -ComObject WScript.Shell).CreateShortcut($env:EZY_LNK); $l.TargetPath = $env:EZY_NODE; '
    + '$l.Arguments = $env:EZY_ARGS; $l.WorkingDirectory = $env:EZY_DIR; $l.WindowStyle = 7; $l.Description = "EZY Descargas"; $l.Save()';
  await new Promise((resolve, reject) => execFile('powershell', ['-NoProfile', '-Command', script], {
    windowsHide: true, env: { ...process.env, EZY_LNK: SHORTCUT, EZY_NODE: process.execPath, EZY_ARGS: `"${SELF}"`, EZY_DIR: DIR },
  }, (e) => (e ? reject(e) : resolve())));
  const values = { DisplayName: NAME, Publisher: 'EZY', InstallLocation: DIR, UninstallString: `"${process.execPath}" "${SELF}" --quitar` };
  for (const [key, value] of Object.entries(values)) await reg('add', UNINSTALL_KEY, '/v', key, '/d', value, '/f');
  for (const key of ['NoModify', 'NoRepair']) await reg('add', UNINSTALL_KEY, '/v', key, '/t', 'REG_DWORD', '/d', '1', '/f');
  launch();
  log('instalado');
}

async function uninstall() {
  await fetch(`http://127.0.0.1:${PORT}/salir`, { method: 'POST', headers: { Origin: WEB, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
  fs.rmSync(SHORTCUT, { force: true });
  await reg('delete', UNINSTALL_KEY, '/f').catch(() => {});
  // La carpeta tiene dentro el programa que está corriendo: se borra cuando este termine
  spawn('cmd', ['/d', '/c', `ping -n 4 127.0.0.1 >nul & rmdir /s /q "${DIR}"`], { cwd: os.tmpdir(), detached: true, windowsHide: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  console.log('\n  EZY Descargas se ha quitado de este ordenador.\n');
}

/** Mantiene abierto el programa. Si una versión nueva no arranca, vuelve a la anterior. */
async function watch() {
  await new Promise((resolve) => net.createServer().once('error', () => process.exit(0)).listen(PORT + 1, '127.0.0.1', resolve));
  for (let fails = 0; ;) {
    const started = Date.now();
    const code = await new Promise((resolve) => {
      spawn(process.execPath, [SELF, '--trabajo'], { cwd: DIR, windowsHide: true, stdio: 'ignore' }).once('exit', resolve).once('error', () => resolve(1));
    });
    if (code === 0) process.exit(0);
    if (code === UPDATED) { fails = 0; continue; }
    if (code === TAKEN) { await sleep(20_000); continue; }
    fails = Date.now() - started < 30_000 ? fails + 1 : 0;
    log('se ha cerrado con código', code, `(${fails})`);
    if (fails >= 3 && fs.existsSync(PREVIOUS)) {
      fs.writeFileSync(REJECTED, sha(fs.readFileSync(SELF)));
      fs.renameSync(PREVIOUS, SELF);
      log('vuelvo a la versión anterior');
      fails = 0;
    }
    await sleep(Math.min(60_000, 2000 * 2 ** fails));
  }
}

// ── El trabajo ──

async function work() {
  process.on('uncaughtException', (e) => { log('ERROR grave:', e.stack || e.message); process.exit(1); });
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });

  const jobs = new Set();
  let running = 0;
  const line = [];
  const files = new Map();

  // ── Piezas: se bajan la primera vez de sus páginas oficiales y se comprueba que son las suyas ──
  const parts = { yt: { got: 0, total: 0 }, ff: { got: 0, total: 0 } };
  let ready = false;
  let problem = null;

  async function grab(url, onSize) {
    const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
    const chunks = [];
    let got = 0;
    const total = Number(res.headers.get('content-length')) || 0;
    for await (const chunk of res.body) { chunks.push(chunk); got += chunk.length; onSize?.(got, total); }
    return Buffer.concat(chunks);
  }
  const put = (file, data) => { fs.writeFileSync(`${file}.nuevo`, data); fs.renameSync(`${file}.nuevo`, file); };

  // yt-dlp va en una carpeta por versión: arranca antes que el .exe suelto y se cambia sin tocar la que está en uso
  const versions = () => fs.readdirSync(DIR).filter((d) => /^yt-dlp-[\d.]+$/.test(d) && fs.existsSync(path.join(DIR, d, 'yt-dlp.exe'))).sort();
  let ytdlp = versions().pop() || null;
  let lastYtdlp = 0;

  async function getYtdlp() {
    const page = await fetch(`${YTDLP_URL}/latest`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    const version = page.headers.get('location')?.match(/\/tag\/([\d.]+)$/)?.[1];
    if (!version) throw new Error('no se sabe cuál es el último yt-dlp');
    lastYtdlp = Date.now();
    const name = `yt-dlp-${version}`;
    if (name === ytdlp) return;
    const url = `${YTDLP_URL}/download/${version}`;
    const [zip, sums] = await Promise.all([grab(`${url}/yt-dlp_win.zip`, (got, total) => { parts.yt = { got, total }; }), grab(`${url}/SHA2-256SUMS`)]);
    if (!sums.toString().includes(`${sha(zip)}  yt-dlp_win.zip`)) throw new Error('yt-dlp no es el esperado');
    const fresh = path.join(TMP, name);
    fs.rmSync(fresh, { recursive: true, force: true });
    fs.mkdirSync(fresh, { recursive: true });
    fs.writeFileSync(`${fresh}.zip`, zip);
    await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', `${fresh}.zip`, '-C', fresh]);
    await run(path.join(fresh, 'yt-dlp.exe'), ['--ignore-config', '--version']);
    fs.rmSync(path.join(DIR, name), { recursive: true, force: true });
    fs.renameSync(fresh, path.join(DIR, name));
    fs.rmSync(`${fresh}.zip`, { force: true });
    ytdlp = name;
    log('yt-dlp', version);
    // Queda la anterior, que puede estar en uso; las demás sobran
    for (const old of versions().slice(0, -2)) fs.rm(path.join(DIR, old), { recursive: true, force: true }, () => {});
  }

  async function getParts() {
    await Promise.all([
      fs.existsSync(FFMPEG) || grab(FFMPEG_URL, (got, total) => { parts.ff = { got, total }; }).then((gz) => {
        if (sha(gz) !== FFMPEG_SHA) throw new Error('ffmpeg no es el esperado');
        put(FFMPEG, gunzipSync(gz));
      }),
      ytdlp || getYtdlp(),
    ]);
  }
  (async () => {
    for (let wait = 3000; ; wait = Math.min(60_000, wait * 2)) {
      try {
        await getParts();
        ready = true;
        problem = null;
        log('listo para bajar');
        pump();
        return;
      } catch (e) {
        problem = e.message;
        log('no se pudieron bajar las piezas:', e.message);
        await sleep(wait);
      }
    }
  })();

  // ── Ponerse al día, siempre sin molestar a una descarga ──
  let updating = null;
  const updateYtdlp = () => (updating ||= getYtdlp()
    .catch((e) => log('no se pudo actualizar yt-dlp:', e.message))
    .finally(() => { lastYtdlp = Date.now(); updating = null; }));

  async function updateSelf() {
    try {
      const res = await fetch(`${WEB}/descargas/ayudante.mjs`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      const code = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
      if (!code?.includes('EZY Descargas') || sha(code) === sha(fs.readFileSync(SELF))) return;
      if (fs.existsSync(REJECTED) && fs.readFileSync(REJECTED, 'utf8') === sha(code)) return;
      const fresh = path.join(DIR, 'ayudante.nuevo.mjs');
      fs.writeFileSync(fresh, code);
      await run(process.execPath, ['--check', fresh]);
      while (jobs.size) await sleep(5000);
      fs.copyFileSync(SELF, PREVIOUS);
      fs.renameSync(fresh, SELF);
      log('versión nueva: vuelvo a abrirme');
      process.exit(UPDATED);
    } catch (e) {
      log('no se pudo mirar si hay versión nueva:', e.message);
    }
  }
  (async () => {
    for (;;) {
      await updateSelf();
      if (ready && !jobs.size && Date.now() - lastYtdlp > 24 * HOUR) await updateYtdlp();
      await sleep(ready ? 3 * HOUR : 60_000);
    }
  })();

  // ── Una canción ──
  // Cuando YouTube pide calma no se insiste ni se esquiva: se espera cada vez más (1, 2, 4… 15 min)
  let limitedUntil = 0;
  let strikes = 0;
  const BOT_CHECK = /confirm you.{1,8}re not a bot|HTTP Error 429|Too Many Requests|rate.limited|try again later/i;
  const PERMANENT = [
    [/private video/i, 'Este vídeo es privado.'],
    [/confirm your age|age.restricted/i, 'YouTube pide confirmar la edad para este vídeo y no deja bajarlo.'],
    [/members.only|join this channel/i, 'Este vídeo es solo para miembros del canal.'],
    [/available in your country/i, 'Este vídeo no está disponible en tu país.'],
    [/live event|premieres in|is live/i, 'Es un directo o un estreno: podrás bajarlo cuando termine.'],
    [/video (is )?(unavailable|not available)|has been removed|no longer available|account.*terminated/i, 'Este vídeo ya no existe o no está disponible.'],
  ];
  class Definitive extends Error {}
  class Limited extends Error {}
  class Cancelled extends Error {}

  const tool = (job, cmd, args, options) => {
    if (job.cancelled) throw new Cancelled();
    return run(cmd, args, { ...options, onStart: (proc) => { job.proc = proc; } }).catch((e) => { throw job.cancelled ? new Cancelled() : e; });
  };
  const ffmpeg = (job, args) => tool(job, FFMPEG, ['-hide_banner', '-nostdin', '-nostats', '-y', ...args, '-progress', 'pipe:1'], { timeout: 20 * 60_000 });
  const played = (r) => Number([...r.out.matchAll(/out_time_us=(\d+)/g)].pop()?.[1]) / 1e6 || 0;

  /** Tramo que suena, sin el silencio del principio y del final (igual que src/app/api/tools/ytdl/processor.ts). */
  function soundRange(text, total) {
    const starts = [...text.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Number(m[1]));
    const ends = [...text.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
    if (!total || !starts.length) return null;
    const start = starts[0] < 0.1 ? Math.max(0, (ends[0] ?? total) - 0.05) : 0;
    const reachesEnd = (ends[starts.length - 1] ?? total) > total - 0.2;
    const end = reachesEnd ? Math.min(total, starts[starts.length - 1] + 0.3) : total;
    return end - start < 1 || (start === 0 && end === total) ? null : { start, end };
  }

  async function getVideo(job, videoId, dir) {
    const { out } = await tool(job, path.join(DIR, ytdlp, 'yt-dlp.exe'), [
      '--ignore-config', '--no-warnings', '--no-playlist', '--js-runtimes', `node:${process.execPath}`, '--ffmpeg-location', FFMPEG,
      '--retries', '5', '--fragment-retries', '10', '--socket-timeout', '20', '--fixup', 'never', '--no-mtime',
      '-f', 'bestaudio/best', '-o', path.join(dir, 'original.%(ext)s'),
      '--newline', '--progress', '--progress-template', 'download:EZYPROG %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s',
      '--print', 'after_move:EZYDUR=%(duration)s', '--', `https://www.youtube.com/watch?v=${videoId}`,
    ], {
      timeout: 30 * 60_000,
      onLine: (l) => { const m = l.match(/EZYPROG (\d+) ([\d.]+)/); if (m) job.percent = 15 + 55 * Math.min(1, Number(m[1]) / Number(m[2])); },
    });
    const original = fs.readdirSync(dir).find((f) => f.startsWith('original.') && !f.endsWith('.part'));
    if (!original) throw new Error('No ha llegado el archivo');
    return { original: path.join(dir, original), expected: Number(out.match(/EZYDUR=([\d.]+)/)?.[1]) || 0 };
  }

  async function convert(job, { original, expected }, dir) {
    const { format, quality, normalize, trimSilence } = job;
    job.percent = 72;
    // Se descodifica entera: así se sabe cuánto suena de verdad, y un archivo a medias no pasa
    const heard = await ffmpeg(job, ['-i', original, '-map', '0:a:0', '-af', 'silencedetect=noise=-50dB:d=0.5', '-f', 'null', '-']);
    const seconds = played(heard);
    if (seconds < 0.3 || (expected && seconds < expected - Math.min(expected * 0.5, Math.max(2.5, expected * 0.01)))) throw new Error(`Audio incompleto: ${seconds.toFixed(0)} de ${expected} s`);
    const filters = [];
    const range = trimSilence ? soundRange(heard.err, seconds) : null;
    if (range) filters.push(`atrim=start=${range.start.toFixed(3)}:end=${range.end.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
    if (normalize) filters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    const codec = { wav: ['pcm_s16le'], flac: ['flac'], m4a: ['aac', '-b:a', `${quality}k`], mp3: ['libmp3lame', '-b:a', `${quality}k`] }[format];
    job.percent = 80;
    const file = path.join(dir, `cancion.${format}`);
    const made = await ffmpeg(job, ['-i', original, '-map', '0:a:0', '-map_metadata', '-1', ...(filters.length ? ['-af', filters.join(',')] : []),
      '-ar', heard.err.match(/Audio:.*?(\d{4,6}) Hz/)?.[1] || '44100', '-c:a', ...codec, file]);
    const wanted = range ? range.end - range.start : seconds;
    if (played(made) < wanted - 1) throw new Error(`Conversión incompleta: ${played(made).toFixed(0)} de ${wanted.toFixed(0)} s`);
    return { file, seconds: wanted };
  }

  let downloads = process.env.EZY_CARPETA || null;
  /** La carpeta Descargas de Windows, aunque esté movida de sitio. */
  async function downloadsDir() {
    if (!downloads) {
      const text = await reg('query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', '{374DE290-123F-4565-9164-39C4925E467B}').catch(() => '');
      downloads = text.match(/REG_(?:EXPAND_)?SZ\s+(.+)/)?.[1].trim().replace(/%([^%]+)%/g, (_, v) => process.env[v] || '') || path.join(os.homedir(), 'Downloads');
    }
    fs.mkdirSync(downloads, { recursive: true });
    return downloads;
  }
  async function keep(file, name, format) {
    const dir = await downloadsDir();
    for (let i = 0; ; i++) {
      const target = path.join(dir, `${name}${i ? ` (${i})` : ''}.${format}`);
      try { fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL); return path.basename(target); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  }

  async function song(job) {
    let last;
    for (const videoId of job.videos) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (Date.now() < limitedUntil) throw new Limited();
        const dir = fs.mkdtempSync(path.join(TMP, 'c-'));
        try {
          job.percent = 8;
          const { file, seconds } = await convert(job, await getVideo(job, videoId, dir), dir);
          strikes = 0;
          job.percent = 97;
          if (job.saveHere) return { archivo: await keep(file, job.name, job.format), segundos: seconds, videoId };
          const id = randomUUID();
          const kept = path.join(TMP, `${id}.${job.format}`);
          fs.renameSync(file, kept);
          files.set(id, kept);
          setTimeout(() => drop(id), 15 * 60_000);
          return { id, segundos: seconds, videoId };
        } catch (e) {
          if (e instanceof Cancelled) throw e;
          log('ERROR', videoId, e.message.slice(0, 220));
          if (BOT_CHECK.test(e.message)) {
            if (Date.now() > limitedUntil) limitedUntil = Date.now() + Math.min(15, 2 ** strikes++) * 60_000;
            throw new Limited();
          }
          const reason = PERMANENT.find(([re]) => re.test(e.message))?.[1];
          last = reason ? new Definitive(reason) : new Error('No se pudo bajar esta canción. Inténtalo de nuevo en un momento.');
          if (reason) break;
          // YouTube cambia a menudo: antes de repetir, comprobar que yt-dlp está al día
          if (Date.now() - lastYtdlp > 3 * HOUR) await updateYtdlp();
          else await sleep(2000 * attempt);
        } finally {
          fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }, () => {});
        }
      }
    }
    throw last;
  }
  const drop = (id) => { const f = files.get(id); files.delete(id); if (f) fs.rm(f, { force: true }, () => {}); };

  function pump() {
    // Tras un aviso de YouTube se tantea con una sola antes de volver a ir de cuatro en cuatro
    while (ready && running < (strikes ? 1 : AT_ONCE) && line.length) {
      const job = line.shift();
      if (job.cancelled) continue;
      running++;
      const started = Date.now();
      Promise.resolve().then(() => song(job)).then(
        (r) => { log('bajada', r.videoId, `${r.segundos.toFixed(0)} s en ${((Date.now() - started) / 1000).toFixed(1)} s`); job.end({ tipo: 'listo', ...r }); },
        (e) => job.end(e instanceof Limited
          ? { tipo: 'espera', hasta: limitedUntil }
          : { tipo: 'error', error: e.message, definitivo: e instanceof Definitive }),
      ).finally(() => { running--; pump(); });
    }
  }

  // ── Hablar con la web. Solo se atiende a la suya, y solo desde este ordenador ──
  const status = () => {
    const { yt, ff } = parts;
    const total = (yt.total || 23e6) + (ff.total || 29e6);
    return { app: 'ezy-descargas', api: API, listo: ready, preparando: ready ? null : Math.min(99, Math.round(((yt.got + ff.got) / total) * 100)), problema: problem, hasta: limitedUntil > Date.now() ? limitedUntil : null };
  };
  const FORMATS = ['mp3', 'wav', 'flac', 'm4a'];
  const QUALITIES = ['320', '256', '192', '128'];
  const cleanName = (v) => String(v || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180).replace(/[. ]+$/, '') || 'audio';

  function startSong(req, res, body) {
    const videos = (Array.isArray(body.videos) ? body.videos : []).filter((v) => /^[\w-]{11}$/.test(v)).slice(0, 5);
    if (!videos.length) { res.writeHead(400).end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
    const send = (data) => { if (!res.destroyed && !res.writableEnded) res.write(`${JSON.stringify(data)}\n`); };
    const job = {
      videos, percent: 2, name: cleanName(body.nombre), saveHere: body.guardar !== 'web',
      format: FORMATS.find((f) => f === body.format) || 'mp3', quality: QUALITIES.find((q) => q === body.quality) || '320',
      normalize: body.normalize === true, trimSilence: body.trimSilence === true,
      end: (data) => { clearInterval(beat); jobs.delete(job); send(data); res.end(); },
    };
    const beat = setInterval(() => send({ tipo: 'progreso', progreso: Math.round(job.percent) }), 700);
    // Si se cierra la página o se quita la canción, no se sigue bajando
    res.on('close', () => { if (jobs.has(job)) { job.cancelled = true; clearInterval(beat); jobs.delete(job); killTree(job.proc); } });
    jobs.add(job);
    line.push(job);
    pump();
  }

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin !== WEB || !['127.0.0.1', 'localhost'].includes((req.headers.host || '').split(':')[0])) return void res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin', WEB);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') {
      return void res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '7200' }).end();
    }
    const { pathname } = new URL(req.url, 'http://x');
    if (req.method === 'GET' && pathname === '/estado') return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(status()));
    if (req.method === 'GET' && pathname.startsWith('/archivo/')) {
      const id = pathname.slice(9);
      const file = files.get(id);
      if (!file) return void res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size });
      return void fs.createReadStream(file).on('error', () => res.destroy()).pipe(res).on('finish', () => drop(id));
    }
    if (req.method === 'POST' && req.headers['content-type']?.startsWith('application/json')) {
      let text = '';
      req.setEncoding('utf8').on('data', (d) => { text += d; if (text.length > 20_000) req.destroy(); }).on('end', () => {
        let body;
        try { body = JSON.parse(text); } catch { return void res.writeHead(400).end(); }
        if (pathname === '/cancion') return startSong(req, res, body);
        if (pathname === '/salir') { res.end('{}'); log('cerrado al quitarlo'); return void setTimeout(() => process.exit(0), 200); }
        res.writeHead(404).end();
      });
      return;
    }
    res.writeHead(404).end();
  });
  server.requestTimeout = 0;
  server.once('error', (e) => { log('no se puede escuchar:', e.message); process.exit(e.code === 'EADDRINUSE' ? TAKEN : 1); });
  server.listen(PORT, '127.0.0.1', () => log('en marcha', `api ${API}`, process.version));
}
