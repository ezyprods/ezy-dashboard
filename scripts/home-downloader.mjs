// Programa del PC de casa: baja de YouTube lo que pide la web (ver src/app/api/tools/ytdl/home.ts).
// Arranca solo al iniciar sesión (tarea de Windows "Ezy Descargas").  Registro: home-downloader.log
import { drive as driveApi, auth } from '@googleapis/drive';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(root, 'scripts', 'home-downloader.log');
const log = (...a) => {
  const line = `${new Date().toISOString()} ${a.join(' ')}\n`;
  process.stdout.write(line);
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1e6) fs.truncateSync(LOG);
    fs.appendFileSync(LOG, line);
  } catch {}
};

// Una sola copia en marcha a la vez (código 0: el .vbs no la vuelve a abrir)
const PORT = Number(process.env.EZY_PUERTO) || 47831;
await new Promise((resolve) => net.createServer().once('error', () => process.exit(0)).listen(PORT, '127.0.0.1', resolve));

process.loadEnvFile(path.join(root, '.env.local'));
const ROOT_ID = process.env.DRIVE_ROOT_FOLDER_ID;
if (!ROOT_ID) throw new Error('Falta DRIVE_ROOT_FOLDER_ID en .env.local');
/** Otra carpeta para probar sin tocar la cola de verdad. */
const QUEUE_NAME = process.env.EZY_COLA || 'descargas-casa';

const oauth = new auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
oauth.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN || process.env.GOOGLE_REFRESH_TOKEN });
const drive = driveApi({ version: 'v3', auth: oauth, timeout: 60_000 });

const shared = { supportsAllDrives: true };
const listShared = { supportsAllDrives: true, includeItemsFromAllDrives: true };
const list = async (q) => (await drive.files.list({ q: `${q} and trashed = false`, fields: 'files(id, name, createdTime, properties)', orderBy: 'createdTime', pageSize: 200, ...listShared })).data.files || [];
const remove = (fileId) => drive.files.delete({ fileId, ...shared }).catch(() => {});
const setProps = (fileId, properties) => drive.files.update({ fileId, requestBody: { properties }, ...shared });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureFolder(name, parent) {
  const [found] = await list(`'${parent}' in parents and name = '${name}' and mimeType = 'application/vnd.google-apps.folder'`);
  if (found) return found.id;
  return (await drive.files.create({ requestBody: { name, parents: [parent], mimeType: 'application/vnd.google-apps.folder' }, fields: 'id', ...shared })).data.id;
}

const run = (cmd, args, timeout) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 50e6 }, (err, stdout, stderr) =>
    err ? reject(new Error(stderr.split('\n').filter((l) => l.includes('ERROR')).pop()?.trim() || (err.killed ? 'Tardó demasiado' : err.message))) : resolve(stdout));
});

/** Segundos que de verdad suenan: descodifica el archivo entero. */
async function playableSeconds(file) {
  const out = await run('ffmpeg', ['-hide_banner', '-nostdin', '-nostats', '-v', 'error', '-i', file, '-map', '0:a:0', '-f', 'null', '-', '-progress', 'pipe:1'], 600_000);
  return Number([...out.matchAll(/out_time_us=(\d+)/g)].pop()?.[1]) / 1e6 || 0;
}

const BOT_CHECK = /confirm you.{1,8}re not a bot|HTTP Error 429|Too Many Requests/i;
const PERMANENT = /private video|video (is )?(unavailable|not available)|has been removed|no longer available|account.*terminated|members.only|join this channel|confirm your age|age.restricted|available in your country|live event|premieres in|is live/i;
const MAX_BOT_TRIES = 8;
const MAX_TRIES = 3;

// Cuando YouTube pide verificación no se insiste ni se esquiva: se espera cada vez más (1, 2, 4… hasta 15 min)
let limitedUntil = 0;
let strikes = 0;

/** YouTube cambia a menudo: yt-dlp se actualiza solo cada día, y también si algo falla sin motivo claro. */
let lastUpdate = 0;
let updating = null;
function update() {
  updating ||= run('python', ['-m', 'pip', 'install', '-U', '--quiet', 'yt-dlp[default]'], 180_000)
    .then(() => log('yt-dlp al día'), (e) => log('no se pudo actualizar yt-dlp:', e.message))
    .finally(() => { lastUpdate = Date.now(); updating = null; });
  return updating;
}

async function download(folder, job) {
  const videoId = job.properties.videoId;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezy-'));
  const file = path.join(dir, 'a.mp3');
  try {
    log('descargando', videoId);
    const out = await run('yt-dlp', [
      '--no-warnings', '--no-playlist', '--js-runtimes', `node:${process.execPath}`,
      '--retries', '5', '--fragment-retries', '10', '--socket-timeout', '20',
      '-f', 'bestaudio/best', '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '0',
      '--output', path.join(dir, 'a.%(ext)s'), '--print', 'after_move:EZYDUR=%(duration)s',
      '--', `https://www.youtube.com/watch?v=${videoId}`,
    ], 20 * 60_000);
    const duration = Number(out.match(/EZYDUR=([\d.]+)/)?.[1]) || 0;
    const seconds = await playableSeconds(file);
    if (seconds < 0.3 || (duration && seconds < duration - Math.min(duration * 0.5, Math.max(2.5, duration * 0.01)))) throw new Error(`Audio incompleto: ${seconds.toFixed(0)} de ${duration} s`);
    await drive.files.create({
      requestBody: {
        name: `${videoId}.mp3`, parents: [folder],
        properties: { kind: 'audio', videoId, duration: String(duration || Math.round(seconds)), verificado: seconds.toFixed(2) },
      },
      media: { mimeType: 'audio/mpeg', body: fs.createReadStream(file) },
      fields: 'id', ...shared,
    }, { timeout: 15 * 60_000 });
    await remove(job.id);
    log('listo', videoId, `${seconds.toFixed(0)} s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function handle(folder, job) {
  const { videoId } = job.properties;
  if (!/^[\w-]{11}$/.test(videoId || '')) return remove(job.id);
  const fail = (error) => setProps(job.id, { state: 'error', nota: null, error: error.slice(0, 90) }).catch(() => {});
  try {
    await download(folder, job);
    limitedUntil = strikes = 0;
  } catch (e) {
    const message = e.message.replace(/[^\x20-\x7e\u00a0-\u00ff]/g, "'");
    log('ERROR', videoId, message.slice(0, 200));
    const tries = Number(job.properties.intentos || 0) + 1;
    if (BOT_CHECK.test(message)) {
      if (tries >= MAX_BOT_TRIES) return fail('verificacion');
      if (Date.now() > limitedUntil) limitedUntil = Date.now() + Math.min(15, 2 ** strikes++) * 60_000;
      lastBeat = 0; // que la web se entere ya
      return void await setProps(job.id, { nota: 'limitado', intentos: String(tries) }).catch(() => {});
    }
    if (PERMANENT.test(message) || tries >= MAX_TRIES) return fail(message.replace(/^ERROR:\s*(\[\w+\]\s*)?/, ''));
    if (Date.now() - lastUpdate > 3 * 3_600_000) await update();
    await setProps(job.id, { intentos: String(tries) }).catch(() => {});
  }
}

let folder = null;
let lastBeat = 0;
let lastDaily = 0;
const running = new Set();

async function tick() {
  folder ||= await ensureFolder(QUEUE_NAME, await ensureFolder('00_SISTEMA', ROOT_ID));
  const now = Date.now();
  if (now - lastBeat > 30_000) {
    const [beat] = await list(`'${folder}' in parents and name = 'latido'`);
    const properties = { at: String(now), limitado: String(limitedUntil) };
    if (beat) await setProps(beat.id, properties);
    else await drive.files.create({ requestBody: { name: 'latido', parents: [folder], properties }, fields: 'id', ...shared });
    lastBeat = now;
  }
  if (now - lastDaily > 86_400_000) {
    lastDaily = now;
    for (const f of await list(`'${folder}' in parents and name != 'latido'`)) {
      // Los pedidos que esperaban a que se encendiera el PC aguantan una semana
      const days = f.properties?.kind === 'job' ? 7 : 1;
      if (f.properties?.kind && now - Date.parse(f.createdTime) > days * 86_400_000) await remove(f.id);
    }
    if (!process.argv.includes('--no-update')) await update();
  }
  if (now < limitedUntil) return;
  const jobs = await list(`'${folder}' in parents and properties has { key='state' and value='pending' }`);
  for (const job of jobs) {
    // Tras un aviso de YouTube se tantea con una sola canción antes de volver a ir de dos en dos
    if (running.size >= (strikes ? 1 : 2)) break;
    if (running.has(job.id)) continue;
    if (job.properties.nota) await setProps(job.id, { nota: null });
    running.add(job.id);
    handle(folder, job).finally(() => running.delete(job.id));
  }
}

// El puente del estudio de vídeo va en su propio proceso: si falla, las descargas siguen (y se vuelve a abrir)
let puente = null;
const abrirPuente = () => {
  puente = spawn(process.execPath, [path.join(root, 'scripts', 'estudio-puente.mjs')], { cwd: root, windowsHide: true, stdio: 'ignore' });
  let visto = false;
  const otraVez = () => { if (!visto) { visto = true; setTimeout(abrirPuente, 300_000); } };
  puente.once('error', otraVez).once('exit', otraVez);
};
if (!process.env.EZY_COLA) abrirPuente();

/** Cierra para que el .vbs lo abra de nuevo. */
const restart = (why) => { log('se reinicia:', why); puente?.kill(); process.exit(1); };

// Vigilancia: si se queda colgado (red caída, suspensión…) o cambia el programa, se reinicia solo
const self = fileURLToPath(import.meta.url);
const version = fs.statSync(self).mtimeMs;
let lastOk = Date.now();
setInterval(() => {
  if (Date.now() - lastOk > 5 * 60_000) restart('llevaba 5 minutos sin responder');
  if (!running.size && fs.statSync(self, { throwIfNoEntry: false })?.mtimeMs !== version) restart('hay versión nueva');
}, 60_000);

log('en marcha');
for (;;) {
  try { await tick(); lastOk = Date.now(); } catch (e) { log('error:', e.message); folder = null; await sleep(15_000); }
  await sleep(3000);
}
