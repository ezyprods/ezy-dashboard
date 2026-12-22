import type { FolderInfo } from '@/lib/studioIndex';
import type { LibraryNode } from '@/lib/beatLibrary';
import { isSystemOrSpecialFolder, PERSONAL_PROJECTS_ROOT_FOLDER_NAME } from '@/lib/constants';
import { isProjectFolderName } from '@/lib/studioIndex';
import type { IgPost } from '@/types/instagram';
import type { Acceso, Archivo, CambioArchivo, Evento } from './acceso';
import { diferencias, type Cambio } from './diferencias';
import type { FotoEstudio, Trabajo, VideoEstudio } from './estudio';
import { norm } from './lenguaje';

/**
 * Una pasada = un bloque de Claude ensayado en memoria.
 *
 * Cada acción lee lo que necesita, comprueba que tiene sentido y apunta aquí el resultado (JSON
 * cambiados y efectos pendientes) sin escribir nada. Solo si TODAS valen, ejecutar.ts lo escribe.
 * Las acciones siguientes ven lo que han hecho las anteriores, también lo que aún no existe:
 * una carpeta nueva lleva un id provisional que se cambia por el real al crearla.
 */

export class ErrorAccion extends Error {}
export const falla = (mensaje: string): never => { throw new ErrorAccion(mensaje); };

export type Efecto =
  | { t: 'carpeta'; tmp: string; nombre: string; padre: string }
  | { t: 'archivo'; id: string; nombre: string; antes: CambioArchivo; despues: CambioArchivo; padreActual?: string }
  | { t: 'evento'; antes: Evento | null; despues: Omit<Evento, 'id'> | null }
  | { t: 'post'; antes: IgPost | null; despues: IgPost }
  | { t: 'video'; trabajo: Trabajo };

export interface Doc { carpeta: string; nombre: string; id: string | null; antes: unknown; ahora: unknown }

const PROVISIONAL = 'nueva:';
export const esProvisional = (id: string) => id.startsWith(PROVISIONAL);

/** Los JSON antiguos se guardaban con otra forma; aquí siempre se ven con la actual. */
export function normalizarDoc(nombre: string, datos: unknown, inicial: unknown): unknown {
  if (datos === null || datos === undefined || datos === '') return inicial;
  const d = datos as Record<string, unknown>;
  const lista = (clave: string) => (Array.isArray(datos) ? { [clave]: datos } : { ...d, [clave]: Array.isArray(d[clave]) ? d[clave] : [] });
  switch (nombre) {
    case 'matrices.json': return lista('matrices');
    case 'portal_feedback.json': return lista('feedback');
    case 'ezy-config.json': return lista('campaigns');
    case 'payments_db.json': case 'ezy_artists_db.json': return Array.isArray(datos) ? datos : falla(`El archivo ${nombre} no tiene la forma esperada; no lo toco.`);
    case 'beat_library.json': return { ...d, version: 1, sends: Array.isArray(d.sends) ? d.sends : [], assignments: Array.isArray(d.assignments) ? d.assignments : [] };
    default: return datos;
  }
}

/** Elige por id, nombre exacto o único parecido; si hay dudas, el error enseña las opciones. */
export function elegir<T>(que: string, ref: string, opciones: T[], nombre: (o: T) => string, id: (o: T) => string, etiqueta: (o: T) => string = nombre): T {
  const directo = opciones.find(o => id(o) === ref);
  if (directo) return directo;
  const q = norm(ref);
  if (!q) return falla(`«${ref}» no vale como nombre de ${que}`);
  const ver = (os: T[]) => os.slice(0, 8).map(o => `${etiqueta(o)} [${id(o)}]`).join(' · ') + (os.length > 8 ? '…' : '');
  const exactos = opciones.filter(o => norm(nombre(o)) === q);
  if (exactos.length === 1) return exactos[0];
  if (exactos.length > 1) return falla(`hay ${exactos.length} de ${que} «${ref}»: ${ver(exactos)}. Usa el id`);
  const palabras = q.split(' ');
  const parecidos = opciones.filter(o => { const n = ` ${norm(nombre(o))}`; return n.includes(` ${q}`) || palabras.every(p => n.includes(` ${p}`)); });
  if (parecidos.length === 1) return parecidos[0];
  if (parecidos.length > 1) return falla(`«${ref}» puede ser varios de ${que}: ${ver(parecidos)}`);
  const cerca = opciones.filter(o => palabras.some(p => p.length > 2 && norm(nombre(o)).includes(p)));
  return falla(`no encuentro ${que} «${ref}»${cerca.length ? `. ¿Será ${ver(cerca)}?` : opciones.length && opciones.length <= 15 ? `. Hay: ${ver(opciones)}` : ''}`);
}

const sinExtension = (n: string) => n.replace(/\.[a-z0-9]{2,5}$/i, '');
export const CARPETA_MIME = 'application/vnd.google-apps.folder';

export class Pasada {
  lineas: string[] = [];
  avisos: string[] = [];
  efectos: Efecto[] = [];
  docs = new Map<string, Doc>();
  carpetas = new Map<string, FolderInfo>();
  private n = 0;
  private bib?: Promise<{ raiz: string; indice: Map<string, LibraryNode> }>;
  private foto?: Promise<FotoEstudio | null>;
  private posts?: Promise<IgPost[]>;

  private constructor(readonly acceso: Acceso, readonly idBloque: string) {}

  static async abrir(acceso: Acceso, idBloque: string): Promise<Pasada> {
    const p = new Pasada(acceso, idBloque);
    p.carpetas = new Map(await acceso.carpetas());
    return p;
  }

  get iso() { return this.acceso.ahora().toISOString(); }
  aviso(texto: string) { if (!this.avisos.includes(texto)) this.avisos.push(texto); }

  // ── JSON ───────────────────────────────────────────────────────────────────
  /** Documento listo para modificar. `inicial` = cómo sería si aún no existe. */
  async doc<T>(carpeta: string, nombre: string, inicial: T): Promise<T> {
    const clave = `${carpeta}/${nombre}`;
    let d = this.docs.get(clave);
    if (!d) {
      const leido = esProvisional(carpeta) ? { id: null, datos: null } : await this.acceso.leerJson(carpeta, nombre);
      const datos = normalizarDoc(nombre, leido.datos, inicial);
      d = { carpeta, nombre, id: leido.id, antes: structuredClone(datos), ahora: structuredClone(datos) };
      this.docs.set(clave, d);
    }
    return d.ahora as T;
  }
  /** Los que hay que guardar, con sus cambios. */
  cambiados(): (Doc & { cambios: Cambio[] })[] {
    return [...this.docs.values()].flatMap(d => {
      const cambios = diferencias(d.antes, d.ahora);
      return cambios.length ? [{ ...d, cambios }] : [];
    });
  }

  // ── Artistas, proyectos y carpetas ─────────────────────────────────────────
  artistas(): FolderInfo[] {
    return [...this.carpetas.values()].filter(f => f.parent === this.acceso.raiz && !isSystemOrSpecialFolder(f.name));
  }
  artista(ref: unknown): FolderInfo {
    return elegir('artista', String(ref), this.artistas(), f => f.name, f => f.id);
  }
  proyectosDe(artista: string): FolderInfo[] {
    return [...this.carpetas.values()].filter(f => f.parent === artista && isProjectFolderName(f.name));
  }
  /** Admite «Proyecto», «Artista/Proyecto» o id. */
  proyecto(ref: unknown, artista?: unknown): { proyecto: FolderInfo; artista: FolderInfo } {
    let texto = String(ref);
    let de = artista ? this.artista(artista) : null;
    if (!de && !this.carpetas.has(texto) && texto.includes('/')) {
      const [a, ...resto] = texto.split('/');
      de = this.artista(a.trim());
      texto = resto.join('/').trim();
    }
    const opciones = (de ? [de] : this.artistas()).flatMap(a => this.proyectosDe(a.id).map(p => ({ proyecto: p, artista: a })));
    return elegir('proyecto', texto, opciones, o => o.proyecto.name, o => o.proyecto.id, o => `${o.artista.name}/${o.proyecto.name}`);
  }
  /** Primera carpeta por debajo de la raíz del estudio que contiene a esta. null = fuera del estudio. */
  cabeza(id: string | undefined): FolderInfo | null {
    let actual = id;
    for (let i = 0; actual && i < 40; i++) {
      const f = this.carpetas.get(actual);
      if (!f) return null;
      if (f.parent === this.acceso.raiz) return f;
      actual = f.parent;
    }
    return null;
  }
  /** Lo que Claude puede tocar: carpetas de artista y Proyectos personales, nunca las internas. */
  permitida(id: string | undefined): boolean {
    const c = this.cabeza(id);
    return !!c && (!isSystemOrSpecialFolder(c.name) || norm(c.name) === norm(PERSONAL_PROJECTS_ROOT_FOLDER_NAME));
  }
  rutaDe(id: string | undefined): string {
    const partes: string[] = [];
    let actual = id;
    for (let i = 0; actual && actual !== this.acceso.raiz && i < 40; i++) {
      const f = this.carpetas.get(actual);
      if (!f) break;
      partes.unshift(norm(f.name) === norm(PERSONAL_PROJECTS_ROOT_FOLDER_NAME) ? 'Proyectos personales' : f.name);
      actual = f.parent;
    }
    return partes.join('/');
  }
  /** Carpeta por id o por ruta «Artista/Proyecto/Subcarpeta». */
  carpeta(ref: unknown): FolderInfo {
    const texto = String(ref).trim();
    const directa = this.carpetas.get(texto);
    if (directa) return this.permitida(directa.id) ? directa : falla('esa carpeta no es del estudio');
    const [cabeza, ...resto] = texto.split('/').map(x => x.trim()).filter(Boolean);
    const personales = [...this.carpetas.values()].find(f => f.parent === this.acceso.raiz && norm(f.name) === norm(PERSONAL_PROJECTS_ROOT_FOLDER_NAME));
    let actual = personales && ['proyectos personales', 'beats', 'biblioteca'].includes(norm(cabeza)) ? personales : this.artista(cabeza ?? '');
    for (const parte of resto) {
      const hijas = [...this.carpetas.values()].filter(f => f.parent === actual.id);
      actual = elegir(`carpeta dentro de ${actual.name}`, parte, hijas, f => f.name, f => f.id);
    }
    return actual;
  }
  nuevaCarpeta(nombre: string, padre: string): string {
    const tmp = `${PROVISIONAL}${++this.n}:`;
    this.efectos.push({ t: 'carpeta', tmp, nombre, padre });
    this.carpetas.set(tmp, { id: tmp, name: nombre, parent: padre, modifiedTime: this.iso, createdTime: this.iso });
    return tmp;
  }
  /** Cambia un archivo o carpeta; varias veces el mismo se juntan en un solo cambio. */
  cambiarArchivo(a: { id: string; nombre: string; padre?: string; caduca?: number | null }, despues: CambioArchivo) {
    const antes: CambioArchivo = {
      ...(despues.nombre !== undefined && { nombre: a.nombre }), ...(despues.padre !== undefined && { padre: a.padre }),
      ...(despues.caduca !== undefined && { caduca: a.caduca ?? null }), ...(despues.papelera !== undefined && { papelera: false }),
    };
    const previo = this.efectos.find(e => e.t === 'archivo' && e.id === a.id) as Extract<Efecto, { t: 'archivo' }> | undefined;
    if (previo) { previo.antes = { ...antes, ...previo.antes }; Object.assign(previo.despues, despues); }
    else this.efectos.push({ t: 'archivo', id: a.id, nombre: a.nombre, antes, despues: { ...despues }, padreActual: a.padre });
    const f = this.carpetas.get(a.id);
    if (f) {
      if (despues.papelera) this.carpetas.delete(a.id);
      else this.carpetas.set(a.id, { ...f, name: despues.nombre ?? f.name, parent: despues.padre ?? f.parent });
    }
  }

  /** Archivo o carpeta por id o nombre, siempre dentro de lo que Claude puede tocar. */
  async archivo(ref: unknown): Promise<Archivo> {
    const texto = String(ref).trim();
    const vale = (a: Archivo) => !a.papelera && a.mime !== 'application/json' && !a.nombre.toLowerCase().endsWith('.json') && (this.permitida(a.padre) || this.carpetas.get(a.id)?.parent === this.acceso.raiz);
    const conCambios = (a: Archivo): Archivo => {
      const e = this.efectos.find(x => x.t === 'archivo' && x.id === a.id) as Extract<Efecto, { t: 'archivo' }> | undefined;
      return e ? { ...a, ...e.despues } : a;
    };
    if (/^[\w-]{20,80}$/.test(texto)) {
      const a = await this.acceso.archivo(texto);
      if (a) return vale(a) ? conCambios(a) : falla(`«${a.nombre}» no es un archivo del estudio que se pueda tocar`);
    }
    if (texto.includes('/')) {
      const corte = texto.lastIndexOf('/');
      const dentro = this.carpeta(texto.slice(0, corte));
      const hijos = (await this.acceso.contenido(dentro.id)).map(conCambios).filter(vale);
      const nombre = texto.slice(corte + 1);
      return elegir(`archivo en ${this.rutaDe(dentro.id)}`, nombre, hijos, a => (/\.\w{2,5}$/.test(nombre) ? a.nombre : sinExtension(a.nombre)), a => a.id, a => a.nombre);
    }
    const hallados = (await this.acceso.buscarArchivos(sinExtension(texto))).map(conCambios).filter(vale);
    const exactos = hallados.filter(a => norm(a.nombre) === norm(texto));
    return elegir('archivo', texto, exactos.length ? exactos : hallados, a => (exactos.length ? a.nombre : sinExtension(a.nombre)), a => a.id, a => `${this.rutaDe(a.padre)}/${a.nombre}`);
  }

  // ── Beats, Instagram y vídeos ──────────────────────────────────────────────
  biblioteca() { return (this.bib ??= this.acceso.biblioteca()); }
  publicaciones() { return (this.posts ??= this.acceso.publicaciones()); }
  async estudio(): Promise<FotoEstudio> {
    return (await (this.foto ??= this.acceso.estudio())) ?? falla('el estudio de vídeo aún no está conectado: el PC de casa no ha mandado nada todavía');
  }
  async video(ref: unknown, estados?: VideoEstudio['estado'][]): Promise<VideoEstudio> {
    const todos = (await this.estudio()).videos;
    const nombre = (v: VideoEstudio) => `${v.nombre} ${v.formato ?? ''} ${v.marca ?? ''}`;
    const etiqueta = (v: VideoEstudio) => `${v.nombre} (${[v.marca, v.formato, v.estado.replace('_', ' ')].filter(Boolean).join(' · ')})`;
    const opciones = estados ? todos.filter(v => estados.includes(v.estado)) : todos;
    const exactos = opciones.filter(v => norm(v.nombre) === norm(ref));
    if (exactos.length === 1) return exactos[0];
    try { return elegir('vídeo', String(ref), exactos.length ? exactos : opciones, nombre, v => v.ruta, etiqueta); }
    catch (err) {
      const otro = estados ? todos.filter(v => !estados.includes(v.estado) && norm(v.nombre) === norm(ref)) : [];
      if (estados && otro.length) return falla(`${etiqueta(otro[0])}: esa acción solo vale para vídeos ${estados.map(e => e.replace('_', ' ')).join(' o ')}`);
      throw err;
    }
  }
  encolarVideo(trabajo: DistribuirOmit<Trabajo, 'id' | 'pedido'>, pedido: string) {
    this.efectos.push({ t: 'video', trabajo: { ...trabajo, id: `${this.idBloque}-${++this.n}`, pedido } as Trabajo });
  }
}
type DistribuirOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
