import { randomUUID } from 'node:crypto';
import { sanitizeInput } from '@/lib/instagram/validate';
import type { IgMediaItem, IgPost } from '@/types/instagram';
import { campoFicha, camposFicha, fichaDe, formatos, plantilla, type VideoEstudio } from '../estudio';
import { fechaES, FORMATOS_IG, isoAMadrid, madridAIso, norm, cuantos } from '../lenguaje';
import { elegir, falla, type Pasada } from '../pasada';
import { corto, enumerar, lista, txt, type Hacer } from './tipos';

// ── Instagram ────────────────────────────────────────────────────────────────
const MINUTO = 60_000;
/** El activador pasa cada 5 minutos: con menos margen no daría tiempo a cancelarla. */
function hora(p: Pasada, v: unknown): string {
  const iso = madridAIso(txt(v)!);
  if (Date.parse(iso) < p.acceso.ahora().getTime() + 5 * MINUTO) falla(`${fechaES(txt(v)!)} ya ha pasado o faltan menos de 5 minutos`);
  return iso;
}
const valida = (p: Pasada, body: unknown) => {
  const { input, error } = sanitizeInput(body);
  return input ?? falla(error ?? 'Instagram no lo admite');
};
/** Vídeo que sube el PC: aún no tiene id de Drive, pero ya se puede comprobar todo lo demás. */
export const POR_SUBIR = 'pendiente-de-subir';

const programar: Hacer = async (p, a) => {
  if (!!a.video === !!a.archivos) falla('di «video» (de Edición) o «archivos» (de Drive), uno de los dos');
  if (!(await p.acceso.instagramConectado())) falla('Instagram no está conectado: se conecta en la página Instagram de la plataforma');
  const scheduledFor = hora(p, a.cuando);
  let v: VideoEstudio | null = null;
  let media: Partial<IgMediaItem>[];
  if (a.video) {
    v = await p.video(a.video, ['definitivo']);
    if (!v.video) falla(`no encuentro el archivo final de «${v.nombre}»`);
    const f = v.video!;
    if (!f.ruta.toLowerCase().endsWith('.mp4')) falla('el final tiene que ser un MP4');
    media = [{ fileId: POR_SUBIR, kind: 'video', mimeType: 'video/mp4', name: f.ruta.split('/').at(-1)!, width: f.ancho, height: f.alto, duration: f.segundos, size: f.bytes }];
  } else {
    media = await Promise.all(lista(a.archivos).map(async ref => {
      const f = await p.archivo(ref);
      const kind = f.mime.startsWith('video/') ? 'video' as const : 'image' as const;
      if (!['video/mp4', 'video/quicktime', 'image/jpeg'].includes(f.mime)) falla(`«${f.nombre}» no sirve tal cual: Instagram pide MP4 o JPG. Prepáralo en la página Instagram`);
      if (!f.ancho || (kind === 'video' && !f.segundos)) falla(`Google todavía no ha procesado «${f.nombre}»: prueba en unos minutos`);
      return { fileId: f.id, kind, mimeType: f.mime, name: f.nombre, width: f.ancho, height: f.alto, duration: f.segundos, size: f.bytes, sourceFileId: f.id };
    }));
  }
  const format = a.formato ? FORMATOS_IG[a.formato as keyof typeof FORMATOS_IG] : media.length > 1 ? 'CAROUSEL' : media[0].kind === 'video' ? 'REEL' : 'POST';
  const artista = a.artista ? p.artista(a.artista) : null;
  const input = valida(p, {
    format, media, caption: a.texto ?? '', firstComment: a.primer_comentario, collaborators: a.colaboradores, title: a.titulo ?? v?.nombre,
    reel: { shareToFeed: true, trial: a.reel_de_prueba === true }, links: artista ? { artistId: artista.id, artistName: artista.name } : {},
    deleteAt: a.borrar && madridAIso(txt(a.borrar)!), scheduledFor,
  });
  const chocan = (await p.publicaciones()).filter(x => x.status === 'PENDING' && Math.abs(Date.parse(x.scheduledFor) - Date.parse(scheduledFor)) < 60 * MINUTO);
  if (chocan.length) p.aviso(`A esa hora ya hay otra: ${enumerar(chocan.map(x => `${x.title || x.format} a las ${isoAMadrid(x.scheduledFor).slice(11)}`))}.`);
  const post: IgPost = { ...input, id: randomUUID(), createdAt: p.iso, updatedAt: p.iso, status: 'PENDING', scheduledFor, attempts: 0 };
  const nombre = Object.entries(FORMATOS_IG).find(([, f]) => f === format)![0];
  const linea = `Instagram: ${nombre} «${input.title ?? media[0].name}» el ${fechaES(txt(a.cuando)!)}${input.caption ? `, texto «${corto(input.caption, 120)}»` : ', SIN texto'}${input.collaborators.length ? `, con @${input.collaborators.join(', @')}` : ''}`;
  if (v) p.encolarVideo({ tipo: 'instagram', ruta: v.ruta, video: v.video!.ruta, publicacion: post }, `subir «${v.nombre}» y dejarlo programado para el ${fechaES(txt(a.cuando)!)}`);
  else p.efectos.push({ t: 'post', antes: null, despues: post });
  return linea;
};

async function publicacion(p: Pasada, ref: unknown): Promise<IgPost> {
  const todas = (await p.publicaciones()).filter(x => x.status !== 'PUBLISHED' && x.status !== 'PROCESSING');
  const x = elegir('publicación sin publicar', String(ref), todas, y => y.title || y.media[0]?.name || y.caption, y => y.id, y => `${y.title || y.media[0]?.name} ${fechaES(isoAMadrid(y.scheduledFor))}`);
  const previo = p.efectos.findLast(e => e.t === 'post' && e.despues.id === x.id);
  return structuredClone(previo?.t === 'post' ? previo.despues : x);
}
const guardarPost = (p: Pasada, antes: IgPost, despues: IgPost) => { p.efectos.push({ t: 'post', antes, despues: { ...despues, updatedAt: p.iso } }); };
const tituloDe = (x: IgPost) => x.title || x.media[0]?.name || 'sin título';

const editarPost: Hacer = async (p, a) => {
  const x = await publicacion(p, a.publicacion);
  const { scheduledFor, ...input } = valida(p, {
    ...x, scheduledFor: a.cuando ? hora(p, a.cuando) : x.scheduledFor, caption: a.texto ?? x.caption,
    firstComment: a.primer_comentario === null ? undefined : a.primer_comentario ?? x.firstComment, collaborators: a.colaboradores ?? x.collaborators, title: a.titulo ?? x.title,
  });
  const nuevo: IgPost = { ...x, ...input, scheduledFor: scheduledFor!, containers: undefined };
  const cambios = [a.cuando && `para el ${fechaES(txt(a.cuando)!)}`, a.texto && `texto «${corto(txt(a.texto)!, 120)}»`, a.primer_comentario !== undefined && 'primer comentario', a.colaboradores && 'colaboradores', a.titulo && 'título'].filter(Boolean);
  if (!cambios.length) falla('no has dicho qué cambiar');
  guardarPost(p, x, nuevo);
  return `Instagram «${tituloDe(x)}»: ${cambios.join(', ')}`;
};
const cancelar: Hacer = async (p, a) => {
  const x = await publicacion(p, a.publicacion);
  if (x.status === 'CANCELLED') falla('ya estaba cancelada');
  guardarPost(p, x, { ...x, status: 'CANCELLED' });
  return `Instagram «${tituloDe(x)}» (${fechaES(isoAMadrid(x.scheduledFor))}): cancelada`;
};
const reactivar: Hacer = async (p, a) => {
  const x = await publicacion(p, a.publicacion);
  if (x.status === 'PENDING') falla('ya está programada; para cambiarla usa instagram.editar');
  guardarPost(p, x, { ...x, status: 'PENDING', scheduledFor: hora(p, a.cuando), error: undefined, attempts: 0, containers: undefined, claim: undefined });
  return `Instagram «${tituloDe(x)}»: programada otra vez para el ${fechaES(txt(a.cuando)!)}`;
};

// ── Edición de vídeo ─────────────────────────────────────────────────────────
/** Traduce los campos a las etiquetas exactas de la FICHA; si uno no existe, enseña las que hay. */
function encajarFicha(texto: string, datos: Record<string, string>): Record<string, string> {
  const malos: string[] = [];
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(datos)) { const c = campoFicha(texto, k); if (c) out[c] = v; else malos.push(k); }
  if (malos.length) falla(`la ficha no tiene ${enumerar(malos.map(m => `«${m}»`))}. Campos: ${camposFicha(texto).join(' · ')}`);
  return out;
}
const preparar: Hacer = async (p, a) => {
  const foto = await p.estudio();
  const nombre = txt(a.nombre)!.trim();
  if (/[\\/:*?"<>|]|^\.|\.$/.test(nombre)) falla('el nombre no puede llevar \\ / : * ? " < > |');
  const base = plantilla(foto, txt(a.formato)!) ?? falla(`no hay formato «${a.formato}». Hay: ${formatos(foto).join(', ')}`);
  // Si ya ha dejado lo grabado en 1 Nuevos sin ficha, se completa esa misma carpeta
  const ya = foto.videos.find(v => v.estado === 'sin_empezar' && norm(v.nombre) === norm(nombre));
  if (ya && fichaDe(foto, ya)) falla(`«${ya.nombre}» ya está preparado en 1 Nuevos; para completar su ficha usa video.ficha`);
  const formato = norm(a.formato);
  const suya: Record<string, string> = { beats: 'ezy', mezcla: 'ezy', vivalavida: 'vivalavida', vudu: 'vudu' };
  if (suya[formato] && suya[formato] !== a.marca) falla(`el formato ${formato} es de ${suya[formato]}, no de ${a.marca}: las marcas no se mezclan`);
  const ficha = a.ficha ? encajarFicha(base, a.ficha as Record<string, string>) : {};
  p.encolarVideo({ tipo: 'preparar', nombre: ya ? ya.ruta.split('/').at(-1)! : nombre, marca: txt(a.marca)!, formato: formato.toUpperCase(), ficha, notas: txt(a.notas) }, `preparar «${nombre}» en 1 Nuevos`);
  const faltan = camposFicha(base).filter(c => !(c in ficha));
  return `Vídeo nuevo «${nombre}» (${a.marca} · ${formato.toUpperCase()}): carpeta en 1 Nuevos con su ficha${faltan.length ? `; quedan por rellenar: ${enumerar(faltan.map(c => c.replace(/\s*\(.*?\)/g, '')), 8)}` : ''}`;
};
const ficha: Hacer = async (p, a) => {
  const v = await p.video(a.video, ['sin_empezar', 'en_edicion', 'para_revisar']);
  const texto = fichaDe(await p.estudio(), v) ?? falla(`«${v.nombre}» todavía no tiene ficha`);
  const datos = encajarFicha(texto, a.ficha as Record<string, string>);
  p.encolarVideo({ tipo: 'ficha', ruta: v.ruta, ficha: datos }, `ficha de «${v.nombre}»`);
  return `Ficha de «${v.nombre}»: ${Object.entries(datos).map(([k, x]) => `${k.replace(/\s*\(.*?\)/g, '')} = ${corto(x, 50)}`).join('; ')}`;
};
const cambios: Hacer = async (p, a) => {
  const v = await p.video(a.video, ['para_revisar', 'en_edicion', 'definitivo']);
  if (v.estado === 'definitivo') p.aviso(`«${v.nombre}» ya es definitivo: los cambios se harán como un rehecho, sin perder el que hay.`);
  p.encolarVideo({ tipo: 'cambios', ruta: v.ruta, cambios: lista(a.cambios), version: v.version }, `apuntar los cambios de «${v.nombre}»`);
  return `Cambios para «${v.nombre}»${v.version ? ` v${v.version}` : ''}: ${lista(a.cambios).map(c => `«${corto(c, 90)}»`).join(', ')}. Se hacen al abrir una sesión de edición`;
};
const nota: Hacer = async (p, a) => {
  const v = await p.video(a.video, ['en_edicion', 'para_revisar', 'sin_empezar']);
  p.encolarVideo({ tipo: 'nota', ruta: v.ruta, texto: txt(a.texto)! }, `nota en «${v.nombre}»`);
  return `Nota en «${v.nombre}»: «${corto(txt(a.texto)!, 90)}»`;
};
const enlace: Hacer = async (p, a) => {
  const v = await p.video(a.video);
  if (!v.video) return falla(`«${v.nombre}» todavía no tiene ninguna entrega`);
  p.encolarVideo({ tipo: 'enlace', ruta: v.ruta, video: v.video.ruta, nombre: v.nombre }, `subir «${v.nombre}» para verlo en el móvil`);
  return `Subir «${v.nombre}»${v.version ? ` v${v.version}` : ''} a Drive (${Math.round(v.video.bytes / 1e6)} MB)`;
};
const definitivo: Hacer = async (p, a) => {
  const v = await p.video(a.video, ['para_revisar']);
  const n = Number(/\d+/.exec(txt(a.version)!)?.[0]);
  if (n !== v.version) falla(`la última entrega de «${v.nombre}» es la v${v.version}, no la ${a.version}`);
  if (v.pedidos.length) p.aviso(`«${v.nombre}» tiene ${cuantos(v.pedidos.length, 'cambio pedido', 'cambios pedidos')} sin hacer: ${enumerar(v.pedidos.map(x => corto(x, 60)), 3)}.`);
  p.encolarVideo({ tipo: 'definitivo', ruta: v.ruta, version: n }, `archivar «${v.nombre}» v${n} como definitivo`);
  return `DEFINITIVO: «${v.nombre}» v${n} ${v.rehecho ? 'sustituye al definitivo que había (que queda guardado en sus versiones)' : 'pasa entero a 3 Editados (No Subidos)'}`;
};

export const publicar: Record<string, Hacer> = {
  'instagram.programar': programar, 'instagram.editar': editarPost, 'instagram.cancelar': cancelar, 'instagram.reactivar': reactivar,
  'video.preparar': preparar, 'video.ficha': ficha, 'video.cambios': cambios, 'video.nota': nota, 'video.enlace': enlace, 'video.definitivo': definitivo,
};
