import type { FolderInfo } from '@/lib/studioIndex';
import type { LibraryNode } from '@/lib/beatLibrary';
import type { IgPost } from '@/types/instagram';
import type { Acceso, Archivo, Evento } from '@/lib/claude/acceso';
import type { FotoEstudio, Trabajo } from '@/lib/claude/estudio';
import type { Historial, Registro } from '@/lib/claude/historial';
import type { Entorno } from '@/lib/claude/motor';

/** Un estudio entero en memoria: mismas reglas que Drive, sin tocar nada de verdad. */
const CARPETA = 'application/vnd.google-apps.folder';
type Celdas = { rows?: { id: string; cells?: Record<string, { dueDate?: string; eventId?: string }> }[] };

export class Falso implements Acceso {
  raiz = 'raiz';
  reloj = new Date('2026-12-23T10:00:00Z');
  archivos = new Map<string, Archivo>();
  json = new Map<string, unknown>();
  calendario = new Map<string, Evento>();
  posts = new Map<string, IgPost>();
  trabajos = new Map<string, Trabajo>();
  foto: FotoEstudio | null = null;
  conectado = true;
  escrituras = 0;
  /** Falla la escritura número n (para probar la vuelta atrás) */
  fallaEn = 0;
  pc: (t: Trabajo) => { ok: boolean; texto: string } | null = () => null;
  private n = 0;

  private escribe() { this.escrituras++; if (this.escrituras === this.fallaEn) throw new Error('Drive ha dicho que no'); }
  mete(id: string, nombre: string, padre: string, mime = CARPETA, extra: Partial<Archivo> = {}) { this.archivos.set(id, { id, nombre, padre, mime, ...extra }); return id; }
  estado() { return JSON.stringify([[...this.archivos].sort(), [...this.json].sort(), [...this.calendario].sort(), [...this.posts].sort()]); }

  ahora() { return this.reloj; }
  async carpetas() {
    const m = new Map<string, FolderInfo>();
    for (const a of this.archivos.values()) if (a.mime === CARPETA && !a.papelera) m.set(a.id, { id: a.id, name: a.nombre, parent: a.padre, modifiedTime: '2026-12-01T00:00:00Z', createdTime: '2026-01-01T00:00:00Z' });
    return m;
  }
  async leerJson(carpeta: string, nombre: string) { const k = `${carpeta}/${nombre}`; return { id: this.json.has(k) ? k : null, datos: structuredClone(this.json.get(k) ?? null) }; }
  async carpetasCon(nombre: string) { return [...this.json.keys()].flatMap(k => (k.endsWith(`/${nombre}`) ? [k.slice(0, -nombre.length - 1)] : [])); }
  async guardarJson(carpeta: string, nombre: string, _id: string | null, datos: unknown) { this.escribe(); const k = `${carpeta}/${nombre}`; this.json.set(k, structuredClone(datos)); return k; }
  async crearCarpeta(nombre: string, padre: string) { this.escribe(); return this.mete(`carpeta-creada-numero-${++this.n}`, nombre, padre); }
  async archivo(id: string) { return structuredClone(this.archivos.get(id) ?? null); }
  async buscarArchivos(texto: string) { return [...this.archivos.values()].filter(a => !a.papelera && a.nombre.toLowerCase().includes(texto.toLowerCase())).map(a => ({ ...a })); }
  async contenido(carpeta: string) { return [...this.archivos.values()].filter(a => a.padre === carpeta && !a.papelera).map(a => ({ ...a })); }
  async cambiarArchivo(id: string, cambio: object) { this.escribe(); Object.assign(this.archivos.get(id)!, cambio); }
  async biblioteca() {
    const indice = new Map<string, LibraryNode>();
    for (const a of this.archivos.values()) {
      let p = a.padre; while (p && p !== 'personales') p = this.archivos.get(p)?.padre;
      if (p && !a.papelera) indice.set(a.id, { id: a.id, name: a.nombre, parentId: a.padre, isFolder: a.mime === CARPETA, mimeType: a.mime } as LibraryNode);
    }
    return { raiz: 'personales', indice };
  }
  async sincronizarMatriz(titulo: string, nueva: unknown, vieja: unknown) {
    const celdas = (g: unknown) => ((g as Celdas)?.rows ?? []).flatMap(r => Object.entries(r.cells ?? {}).map(([c, x]) => ({ k: `${r.id}/${c}`, x })));
    const vivos = new Set<string>();
    for (const { k, x } of celdas(nueva)) {
      if (!x.dueDate) { if (x.eventId) { this.calendario.delete(x.eventId); delete x.eventId; } continue; }
      x.eventId ??= `evento-${++this.n}`;
      vivos.add(x.eventId);
      this.calendario.set(x.eventId, { id: x.eventId, titulo: `[${titulo}] ${k}`, descripcion: 'Fase: algo', inicio: x.dueDate, fin: x.dueDate });
    }
    for (const { x } of celdas(vieja)) if (x.eventId && !vivos.has(x.eventId)) this.calendario.delete(x.eventId);
  }
  async evento(id: string) { return structuredClone(this.calendario.get(id) ?? null); }
  async eventos(_d: string, _h: string, texto?: string) { return [...this.calendario.values()].filter(e => !texto || e.titulo.toLowerCase().includes(texto.toLowerCase())); }
  async guardarEvento(e: Omit<Evento, 'id'> & { id?: string }) { this.escribe(); const id = e.id ?? `evento-${++this.n}`; this.calendario.set(id, structuredClone({ ...e, id })); return id; }
  async borrarEvento(id: string) { this.escribe(); this.calendario.delete(id); }
  async instagramConectado() { return this.conectado; }
  async publicaciones() { return [...this.posts.values()].map(p => structuredClone(p)); }
  async publicacion(id: string) { return structuredClone(this.posts.get(id) ?? null); }
  async guardarPublicacion(p: IgPost) { this.escribe(); this.posts.set(p.id, structuredClone(p)); }
  async borrarPublicacion(id: string) { this.escribe(); this.posts.delete(id); }
  async estudio() { return structuredClone(this.foto); }
  async encolar(t: Trabajo) { this.trabajos.set(t.id, structuredClone(t)); }
  async respuesta(id: string) { const t = this.trabajos.get(id)!; const r = this.pc(t); if (r) this.trabajos.delete(id); return r; }
  async cancelarTrabajo(id: string) { return this.trabajos.delete(id); }
}

export class HistorialFalso implements Historial {
  registros = new Map<string, Registro>();
  async buscar(id: string) { return structuredClone(this.registros.get(id) ?? null); }
  async abrir(r: Registro) { const previo = this.registros.get(r.id); if (previo && previo.estado !== 'fallido') return false; this.registros.set(r.id, structuredClone(r)); return true; }
  async guardar(r: Registro) { this.registros.set(r.id, structuredClone(r)); }
  async lista() { return []; }
}

const celda = (status: string, mas = {}) => ({ status, ...mas });
export const FICHA_BEATS = `# FICHA\n\n- Nombre del vídeo: []\n- Tramo (de → a): []\n- BPM y tono: []\n- Texto de portada: []\n`;

export function estudioDePrueba() {
  const a = new Falso();
  a.mete('sao', 'SAO', 'raiz'); a.mete('problem', 'Problem', 'raiz'); a.mete('raul', 'Raúl Bagán', 'raiz'); a.mete('rbalaga', 'RBalaga', 'raiz');
  a.mete('interna', '00_SISTEMA', 'raiz'); a.mete('personales', '00_PROYECTOS_PERSONALES', 'raiz');
  a.mete('album', 'Álbum Ezy', 'sao'); a.mete('enmi', 'En Mí', 'sao'); a.mete('dile1', 'Dile ft. Marce', 'problem'); a.mete('dile2', 'Dile ft. Marce', 'problem');
  a.mete('titerito', 'Titerito', 'rbalaga');
  a.mete('mix-en-mi-0000000000000', 'En Mí Mix v3.wav', 'enmi', 'audio/wav', { bytes: 5e7 });
  a.mete('secreto-00000000000000', 'claves.txt', 'interna', 'text/plain');
  a.mete('pack', 'Reggaeton 2026', 'personales'); a.mete('beat1', 'Perreo 98.mp3', 'pack', 'audio/mpeg'); a.mete('beat2', 'Dembow 105.mp3', 'pack', 'audio/mpeg');
  a.json.set('raiz/ezy_artists_db.json', [{ id: 'sao', name: 'SAO', status: 'active' }]);
  a.json.set('sao/artist_config.json', { id: 'sao', name: 'SAO', status: 'active', notes: 'Grupo', createdAt: 'x', updatedAt: 'x' });
  a.json.set('sao/matrices.json', { matrices: [
    { id: 'm1', name: 'Álbum Ezy', projectId: 'album', forceStatus: 'active', productionGrid: { mode: 'simple', columns: [{ id: 'c1', name: 'Mix', type: 'status' }, { id: 'c2', name: 'Master', type: 'status' }, { id: 'c3', name: 'Pendiente', type: 'checklist' }], rows: [
      { id: 'r1', name: 'En Mí', cells: { c1: celda('done'), c2: celda('todo') } }, { id: 'r2', name: 'Otro Nivel', cells: { c1: celda('todo'), c2: celda('todo') } },
    ] } },
  ] });
  // Formato antiguo: la lista suelta
  a.json.set('problem/matrices.json', [
    { id: 'm2', name: 'Te Dejo Sola', forceStatus: 'completed', productionGrid: { columns: [], rows: [{ id: 'x', name: 'Te Dejo Sola', cells: {} }] } },
    { id: 'm3', name: 'Te Dejo Sola', productionGrid: { columns: [{ id: 'k1', name: 'Mix', type: 'status' }], rows: [{ id: 'k', name: 'Te Dejo Sola', cells: { k1: celda('in_progress') } }] } },
  ]);
  a.json.set('problem/portal_feedback.json', { feedback: [{ id: 'fb_1', message: 'más bajo', authorName: 'Problem', timestamp: 'x', isRead: false, trackTitle: 'Dile' }] });
  a.foto = {
    v: 1, hecha: '2026-12-23T09:59:00Z', latido: Date.parse('2026-12-23T09:59:30Z'),
    videos: [
      { ruta: '2 En curso/ezy · Gawar - Noche', nombre: 'NOCHE', marca: 'ezy', formato: 'BEATS', estado: 'para_revisar', version: 2, versiones: [1, 2], pedidos: [], video: { ruta: '2 En curso/ezy · Gawar - Noche/PARA REVISAR - noche_v2.mp4', segundos: 30, ancho: 1080, alto: 1920, bytes: 9e7 } },
      { ruta: '3 Editados/ezy/No Subidos/2026-11-20_en_mi', nombre: 'EN MÍ', marca: 'ezy', formato: 'MEZCLA', estado: 'definitivo', versiones: [], pedidos: [], video: { ruta: '3 Editados/ezy/No Subidos/2026-11-20_en_mi/en_mi.mp4', segundos: 42, ancho: 1080, alto: 1920, bytes: 9e7 } },
    ],
    documentos: { '.claude/skills/beats/FICHA.md': FICHA_BEATS, '.claude/skills/mezcla/FICHA.md': FICHA_BEATS, '2 En curso/ezy · Gawar - Noche/trabajo/FICHA.md': FICHA_BEATS },
  };
  const historial = new HistorialFalso();
  const e: Entorno = { acceso: a, historial, secreto: 'secreto-de-prueba' };
  return { a, historial, e };
}
let n = 0;
export const bloque = (...acciones: object[]) => ({ ezy: 1, id: `prueba-${++n}-a`, resumen: 'prueba', acciones });
