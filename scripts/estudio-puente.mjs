// Puente del estudio de vídeo: une la carpeta «Edcion Videos» de este PC con la plataforma (y con Claude).
//  · Sube a 00_SISTEMA/estudio-video/estudio.json cómo está el estudio, cada vez que cambia algo.
//  · Hace los trabajos que deja la plataforma en esa carpeta (ver src/lib/claude/estudio.ts).
// Lo arranca home-downloader.mjs (tarea de Windows «Ezy Descargas»).  Registro: estudio-puente.log
// Lo que se hace dentro del estudio está en <estudio>/herramientas/puente.py; aquí solo se habla con Drive.
import { drive as driveApi, auth } from '@googleapis/drive';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(root, 'scripts', 'estudio-puente.log');
const log = (...a) => {
  const line = `${new Date().toISOString()} ${a.join(' ')}\n`;
  process.stdout.write(line);
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1e6) fs.truncateSync(LOG);
    fs.appendFileSync(LOG, line);
  } catch {}
};

// Una sola copia en marcha a la vez
await new Promise((resolve) => net.createServer().once('error', () => process.exit(0)).listen(47832, '127.0.0.1', resolve));

process.loadEnvFile(process.env.EZY_ENV || path.join(root, '.env.local'));
const ROOT_ID = process.env.DRIVE_ROOT_FOLDER_ID;
if (!ROOT_ID) throw new Error('Falta DRIVE_ROOT_FOLDER_ID en .env.local');
const ESTUDIO = process.env.ESTUDIO_VIDEO_DIR || path.join(os.homedir(), 'Desktop', 'FL Studio', 'Videos', 'Edcion Videos');
const PUENTE = path.join(ESTUDIO, 'herramientas', 'puente.py');

const oauth = new auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
oauth.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN || process.env.GOOGLE_REFRESH_TOKEN });
const drive = driveApi({ version: 'v3', auth: oauth });

const FOLDER = 'application/vnd.google-apps.folder';
const DIA = 86_400_000;
const shared = { supportsAllDrives: true };
const esc = (t) => t.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const list = async (q, orderBy = 'createdTime') => (await drive.files.list({
  q: `${q} and trashed = false`, fields: 'files(id, name, createdTime, properties, appProperties)', orderBy, pageSize: 200, includeItemsFromAllDrives: true, ...shared,
})).data.files || [];
const tirar = (fileId) => drive.files.update({ fileId, requestBody: { trashed: true }, ...shared });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Carpeta interna, sin compartir (hereda los permisos privados del estudio). */
async function carpeta(nombre, padre, crear = true) {
  const q = `'${padre}' in parents and name = '${esc(nombre)}' and mimeType = '${FOLDER}'`;
  const [ya] = await list(q);
  if (ya || !crear) return ya?.id;
  await drive.files.create({ requestBody: { name: nombre, parents: [padre], mimeType: FOLDER }, fields: 'id', ...shared });
  return (await list(q))[0].id; // la más antigua, por si la web la ha creado a la vez
}

const json = (datos) => ({ mimeType: 'application/json', body: JSON.stringify(datos) });

function python(que, entrada, tope = 300_000) {
  return new Promise((resolve, reject) => {
    const p = spawn('python', ['-I', '-X', 'utf8', PUENTE, que], { cwd: ESTUDIO, windowsHide: true });
    const out = [], err = [];
    const reloj = setTimeout(() => p.kill(), tope);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', (e) => { clearTimeout(reloj); reject(e); });
    p.on('close', (code) => {
      clearTimeout(reloj);
      const texto = Buffer.concat(out).toString('utf8');
      try { if (code === 0) return resolve(JSON.parse(texto)); } catch {}
      reject(new Error(Buffer.concat(err).toString('utf8').trim().split('\n').pop() || `puente.py terminó con ${code}`));
    });
    p.stdin.on('error', () => {});
    p.stdin.end(JSON.stringify(entrada));
  });
}

// ── Vídeos a Drive ───────────────────────────────────────────────────────────
/** Ruta real de un vídeo del estudio; nunca algo de fuera. */
function archivoDe(ruta) {
  const p = path.resolve(ESTUDIO, ruta);
  const rel = path.relative(ESTUDIO, p);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !/^(2 En curso|3 Editados)[\\/]/.test(rel) || !/\.mp4$/i.test(rel)) throw new Error('Esa ruta no es de un vídeo del estudio');
  if (!fs.existsSync(p)) throw new Error('Ya no está ese vídeo (¿se ha movido o archivado?)');
  return p;
}
const subir = async (p, requestBody) => (await drive.files.create({
  requestBody: { mimeType: 'video/mp4', ...requestBody }, media: { mimeType: 'video/mp4', body: fs.createReadStream(p) }, fields: 'id, webViewLink', ...shared,
})).data;

async function enlace(t) {
  const p = archivoDe(t.video);
  const huella = `${fs.statSync(p).size}-${Math.round(fs.statSync(p).mtimeMs)}`;
  const ver = await carpeta('para-ver', base);
  const [ya] = await list(`'${ver}' in parents and properties has { key='huella' and value='${huella}' }`);
  const id = ya?.id ?? (await subir(p, { name: path.basename(p), parents: [ver], properties: { huella } })).id;
  return `«${t.nombre}» para ver en el móvil (privado, con la cuenta de Google del estudio; dura 7 días): https://drive.google.com/file/d/${id}/view`;
}

/** Igual que la página Instagram: el vídeo a 00_INSTAGRAM/Medios y la publicación a Publicaciones/<id>.json */
async function instagram(t) {
  const p = archivoDe(t.video);
  const post = t.publicacion;
  if (!/^[\w-]{8,64}$/.test(post?.id || '')) throw new Error('La publicación no es válida');
  if (Date.parse(post.scheduledFor) < Date.now()) throw new Error('La hora a la que tenía que salir ya ha pasado con el PC apagado: no la programo. Pídela otra vez con otra hora');
  const igRoot = await carpeta('00_INSTAGRAM', ROOT_ID, false);
  const medios = igRoot && await carpeta('Medios', igRoot, false);
  const posts = igRoot && await carpeta('Publicaciones', igRoot, false);
  if (!medios || !posts) throw new Error('Instagram no está configurado en la plataforma');
  const { id } = await subir(p, { name: path.basename(p), parents: [medios] });
  try {
    post.media[0] = { ...post.media[0], fileId: id, size: fs.statSync(p).size };
    post.updatedAt = new Date().toISOString();
    await drive.files.create({
      requestBody: { name: `${post.id}.json`, parents: [posts], mimeType: 'application/json', appProperties: { igStatus: 'PENDING', igAt: post.scheduledFor, igDel: '0' } },
      media: { mimeType: 'application/json', body: JSON.stringify(post, null, 2) }, fields: 'id', ...shared,
    });
  } catch (e) { await tirar(id).catch(() => {}); throw e; }
  const cuando = new Date(post.scheduledFor).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'medium', timeStyle: 'short' });
  return `Vídeo subido y publicación programada para el ${cuando}`;
}

// ── Trabajos ─────────────────────────────────────────────────────────────────
async function hacer(f) {
  // Se reclama antes de leerlo: si la web lo ha cancelado a la vez, gana la papelera
  const { data } = await drive.files.update({ fileId: f.id, requestBody: { properties: { state: 'running' } }, fields: 'trashed', ...shared });
  if (data.trashed) return;
  let t = null, ok = false, respuesta;
  try {
    t = JSON.parse((await drive.files.get({ fileId: f.id, alt: 'media', ...shared }, { responseType: 'text' })).data);
    log('trabajo', t.tipo, t.id);
    if (t.tipo === 'enlace') { respuesta = await enlace(t); ok = true; }
    else if (t.tipo === 'instagram') { respuesta = await instagram(t); ok = true; }
    else ({ ok, texto: respuesta } = await python('hacer', t));
  } catch (e) { respuesta = e.message; }
  log(ok ? 'hecho' : 'ERROR', t?.id || f.name, ok ? '' : respuesta);
  // La foto va antes que la respuesta: quien la espera ya lee el estudio como ha quedado
  if (ok) await foto().catch((e) => log('foto:', e.message));
  await conReintentos(() => drive.files.update({ fileId: f.id, requestBody: { properties: { state: ok ? 'done' : 'error' } }, media: json({ ...t, respuesta }), ...shared }));
}
async function conReintentos(fn) {
  for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= 4) throw e; await espera(2000 * 2 ** i); } }
}

// ── Foto y latido ────────────────────────────────────────────────────────────
let base = null;      // 00_SISTEMA/estudio-video
let fotoId = null;
let ultima = null;    // { videos, documentos } tal como está en Drive
let sinSubir = '';

async function foto() {
  const nueva = await python('foto', ultima ?? {}, 60_000);
  const texto = JSON.stringify(nueva);
  if (ultima && texto === sinSubir) return;
  const hecha = new Date().toISOString();
  const properties = { hecha, at: String(Date.now()) };
  const media = json({ v: 1, hecha, ...nueva });
  if (fotoId) await drive.files.update({ fileId: fotoId, requestBody: { properties }, media, ...shared });
  else fotoId = (await drive.files.create({ requestBody: { name: 'estudio.json', parents: [base], mimeType: 'application/json', properties }, media, fields: 'id', ...shared })).data.id;
  ultima = nueva;
  sinSubir = texto;
  log('estudio al día:', nueva.videos.length, 'vídeos');
}

async function limpiar() {
  const ahora = Date.now();
  for (const f of await list(`'${base}' in parents and name contains 'trabajo-'`)) {
    const edad = ahora - Date.parse(f.createdTime);
    if ((f.properties?.state === 'done' && edad > DIA) || (f.properties?.state === 'error' && edad > 7 * DIA)) await tirar(f.id);
  }
  const ver = await carpeta('para-ver', base, false);
  if (ver) for (const f of await list(`'${ver}' in parents`)) if (ahora - Date.parse(f.createdTime) > 7 * DIA) await tirar(f.id);
}

async function empezar() {
  base = await carpeta('estudio-video', await carpeta('00_SISTEMA', ROOT_ID));
  fotoId = (await list(`'${base}' in parents and name = 'estudio.json'`))[0]?.id ?? null;
  // Lo que estaba a medias al apagar el PC no se repite solo: podría hacerse dos veces
  for (const f of await list(`'${base}' in parents and properties has { key='state' and value='running' }`)) {
    const t = JSON.parse((await drive.files.get({ fileId: f.id, alt: 'media', ...shared }, { responseType: 'text' })).data);
    await drive.files.update({ fileId: f.id, requestBody: { properties: { state: 'error' } }, media: json({ ...t, respuesta: 'El PC se apagó a mitad: comprueba si llegó a hacerse antes de pedirlo otra vez' }), ...shared });
  }
}

let latido = 0, revisado = 0, limpio = 0;
async function vuelta() {
  if (!base) await empezar();
  const ahora = Date.now();
  if (ahora - revisado > 120_000) { await foto(); revisado = ahora; }
  if (ahora - latido > 60_000) { await drive.files.update({ fileId: fotoId, requestBody: { properties: { at: String(ahora) } }, ...shared }); latido = ahora; }
  if (ahora - limpio > DIA) { await limpiar(); limpio = ahora; }
  // De uno en uno y por orden de llegada
  for (const f of await list(`'${base}' in parents and properties has { key='state' and value='pending' }`)) await hacer(f);
}

log('en marcha ·', ESTUDIO);
for (let fallos = 0; ;) {
  try { await vuelta(); fallos = 0; await espera(3000); }
  catch (e) { log('error:', e.message); base = null; fallos++; await espera(Math.min(300_000, 15_000 * fallos)); }
}
