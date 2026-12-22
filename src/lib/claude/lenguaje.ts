/**
 * Lenguaje de acciones EZY v1: lo que Claude puede pedirle a la plataforma, en JSON.
 *
 * Módulo puro (sin Drive ni React): catálogo, lectura tolerante del bloque y validación. Es la única
 * fuente: de aquí salen la guía que lee Claude (`guiaLenguaje`) y los mensajes de error, así que nunca
 * se quedan desfasados. Un bloque es:
 *
 *   { "ezy": 1, "id": "tema-AAAA-MM-DD-a", "resumen": "…", "acciones": [ { "accion": "matriz.marcar", … } ] }
 *
 * Lo ejecuta motor.ts. Entra por el conector (/api/mcp/<clave>) o pegándolo en la página Claude.
 */

export const VERSION = 1;
export const MAX_ACCIONES = 40;

type TipoCampo = 'texto' | 'numero' | 'bool' | 'fecha' | 'fechahora' | 'hora' | 'lista' | 'enum' | 'enums' | 'objeto';
export interface Campo {
  t: TipoCampo;
  req?: boolean;
  /** Admite null para vaciarlo */
  nulo?: boolean;
  valores?: readonly string[];
  ayuda?: string;
}
export interface Accion {
  que: string;
  /** Motivo por el que hace falta el sí de Pablo antes de ejecutarla */
  sensible?: string;
  /** No se puede deshacer sola */
  sinDeshacer?: boolean;
  campos: Record<string, Campo>;
}
export type AccionPedida = { accion: string } & Record<string, unknown>;
export interface Bloque {
  id: string;
  resumen: string;
  prueba: boolean;
  acciones: AccionPedida[];
}

// ── Valores ──────────────────────────────────────────────────────────────────
export const SERVICIOS = { produccion: 'production', mezcla: 'mix', master: 'master', composicion: 'songwriting', otro: 'other' } as const;
export const TIPOS_PROYECTO = { single: 'single', ep: 'ep', album: 'album', libre: 'free' } as const;
export const ESTADOS_PROYECTO = { activo: 'active', terminado: 'completed', archivado: 'archived' } as const;
export const ESTADOS_CELDA = { pendiente: 'todo', en_progreso: 'in_progress', revision: 'review', hecho: 'done' } as const;
export const ESTADOS_MATRIZ = { automatico: null, activa: 'active', completada: 'completed' } as const;
export const TIPOS_FASE = { estado: 'status', archivo: 'file', lista: 'checklist', texto: 'text', fecha: 'date' } as const;
export const ESTADOS_PAGO = { pendiente: 'pending', parcial: 'partial', pagado: 'paid' } as const;
export const METODOS_PAGO = { efectivo: 'cash', transferencia: 'transfer', bizum: 'bizum', otro: 'other' } as const;
export const APARTADOS_PORTAL = { proyectos: 'projects', pagos: 'finances', mezclas: 'bounces', estado: 'tasks', previews: 'releases', beats: 'beats' } as const;
export const HERRAMIENTAS_PORTAL = { descargador: 'downloader', conversor: 'converter', recortador: 'trimmer', metadatos: 'tags', detector: 'detector', stems: 'stems' } as const;
export const FORMATOS_IG = { reel: 'REEL', historia: 'STORY', post: 'POST', carrusel: 'CAROUSEL' } as const;
export const MARCAS_VIDEO = ['ezy', 'vivalavida', 'vudu'] as const;

const f = (t: TipoCampo, extra: Partial<Campo> = {}): Campo => ({ t, ...extra });
const r = (t: TipoCampo, extra: Partial<Campo> = {}): Campo => ({ t, req: true, ...extra });
const de = (o: object) => Object.keys(o);
const ARTISTA_OPC = f('texto', { ayuda: 'solo si el nombre se repite en varios artistas' });
const FICHA_ARTISTA: Record<string, Campo> = {
  genero: f('lista'), email: f('texto', { nulo: true }), telefono: f('texto', { nulo: true }), instagram: f('texto', { nulo: true }),
  etiquetas: f('lista'), servicios: f('enums', { valores: de(SERVICIOS) }), notas: f('texto', { nulo: true }),
};
const PUBLICO = 'lo ve el artista en su portal';
const IG = 'sale publicado en el Instagram @ezyprods';

export const CATALOGO: Record<string, Accion> = {
  // Artistas y proyectos
  'artista.crear': { que: 'Artista nuevo con su carpeta en Drive', campos: { nombre: r('texto'), ...FICHA_ARTISTA } },
  'artista.editar': { que: 'Cambia la ficha', campos: { artista: r('texto'), nombre: f('texto'), ...FICHA_ARTISTA, añadir_etiquetas: f('lista'), quitar_etiquetas: f('lista'), añadir_nota: f('texto'), estado: f('enum', { valores: ['activo', 'archivado'] }) } },
  'artista.eliminar': { que: 'Su carpeta entera va a la papelera de Drive (30 días)', sensible: 'elimina un artista con todos sus archivos', campos: { artista: r('texto') } },
  'proyecto.crear': { que: 'Proyecto nuevo (carpeta) de un artista', campos: { artista: r('texto'), titulo: r('texto'), tipo: f('enum', { valores: de(TIPOS_PROYECTO) }), entrega: f('fecha'), lanzamiento: f('fecha'), notas: f('texto') } },
  'proyecto.editar': { que: 'Cambia la ficha o el nombre del proyecto', campos: { proyecto: r('texto'), artista: ARTISTA_OPC, titulo: f('texto'), tipo: f('enum', { valores: de(TIPOS_PROYECTO) }), estado: f('enum', { valores: de(ESTADOS_PROYECTO) }), entrega: f('fecha', { nulo: true }), lanzamiento: f('fecha', { nulo: true }), presupuesto: f('numero', { nulo: true }), notas: f('texto', { nulo: true }), añadir_nota: f('texto'), descargar_solo_si_paga: f('bool') } },
  'proyecto.sesion': { que: 'Apunta una sesión de trabajo en el cronómetro del proyecto', campos: { proyecto: r('texto'), artista: ARTISTA_OPC, duracion: r('texto', { ayuda: '«2h 30m»' }), descripcion: f('texto'), fecha: f('fecha') } },
  'proyecto.eliminar': { que: 'La carpeta va a la papelera de Drive (30 días)', sensible: 'elimina un proyecto con sus archivos', campos: { proyecto: r('texto'), artista: ARTISTA_OPC } },

  // Matrices de producción (canciones × fases)
  'matriz.crear': { que: 'Tabla de canciones × fases', campos: { artista: r('texto'), nombre: r('texto'), canciones: f('lista'), fases: f('lista', { ayuda: 'por defecto Archivos, Mix, Master' }), proyecto: f('texto'), copiar_de: f('texto', { ayuda: 'otra matriz: copia fases y canciones sin estados' }) } },
  'matriz.editar': { que: 'Cambia nombre, estado, canciones o fases', campos: { matriz: r('texto'), artista: ARTISTA_OPC, nombre: f('texto'), estado: f('enum', { valores: de(ESTADOS_MATRIZ) }), proyecto: f('texto', { nulo: true }), añadir_canciones: f('lista'), quitar_canciones: f('lista'), añadir_fases: f('lista'), tipo_fase: f('enum', { valores: de(TIPOS_FASE), ayuda: 'de las que se añaden; por defecto estado' }), quitar_fases: f('lista') } },
  'matriz.marcar': { que: 'Pone estado, fecha límite o nota a una o varias casillas. La fecha crea su evento en el calendario del estudio', campos: { canciones: r('lista', { ayuda: 'nombres o ["todas"]' }), fases: r('lista', { ayuda: 'nombres o ["todas"]' }), estado: f('enum', { valores: de(ESTADOS_CELDA) }), fecha: f('fecha', { nulo: true }), nota: f('texto', { nulo: true }), matriz: f('texto', { ayuda: 'solo si la canción sale en varias' }), artista: ARTISTA_OPC } },
  'matriz.renombrar': { que: 'Cambia el nombre de una canción o de una fase', campos: { cancion: f('texto'), fase: f('texto'), a: r('texto'), matriz: f('texto'), artista: ARTISTA_OPC } },
  'matriz.comentar': { que: 'Añade una línea a las notas de una canción', campos: { cancion: r('texto'), texto: r('texto'), matriz: f('texto'), artista: ARTISTA_OPC } },
  'matriz.checklist': { que: 'Lista de cosas por hacer dentro de una casilla', campos: { cancion: r('texto'), fase: r('texto'), añadir: f('lista'), hechos: f('lista'), quitar: f('lista'), fecha: f('fecha', { ayuda: 'límite de lo que se añade' }), matriz: f('texto'), artista: ARTISTA_OPC } },
  'matriz.eliminar': { que: 'Borra la matriz y sus eventos del calendario', sensible: 'elimina una matriz', campos: { matriz: r('texto'), artista: ARTISTA_OPC } },
  'campaña.guardar': { que: 'Crea o cambia un grupo de proyectos (álbum o singles) de un artista', campos: { artista: r('texto'), nombre: r('texto'), tipo: f('enum', { valores: ['album', 'singles'] }), proyectos: f('lista'), descripcion: f('texto', { nulo: true }) } },
  'campaña.eliminar': { que: 'Quita el grupo; los proyectos no se tocan', campos: { artista: r('texto'), nombre: r('texto') } },

  // Portal del artista
  'portal.editar': { que: 'Qué ve el artista en su portal', campos: { artista: r('texto'), bienvenida: f('texto', { nulo: true }), mostrar: f('enums', { valores: de(APARTADOS_PORTAL) }), ocultar: f('enums', { valores: de(APARTADOS_PORTAL) }), ocultar_proyectos: f('lista'), mostrar_proyectos: f('lista'), herramientas: f('enums', { valores: de(HERRAMIENTAS_PORTAL), ayuda: 'las que puede usar; [] = ninguna' }) } },
  'portal.responder': { que: 'Mensaje de Pablo al artista', sensible: PUBLICO, campos: { artista: r('texto'), mensaje: r('texto'), responde_a: f('texto', { ayuda: 'id del mensaje' }) } },
  'portal.leido': { que: 'Marca mensajes como leídos', campos: { artista: r('texto'), mensajes: f('lista', { ayuda: 'ids; sin esto, todos' }) } },
  'preview.editar': { que: 'Nombre o visibilidad de una preview (lanzamiento)', campos: { preview: r('texto'), artista: ARTISTA_OPC, titulo: f('texto'), publica: f('bool') } },

  // Beats (Proyectos personales)
  'beats.enviar': { que: 'Pone beats o carpetas en el portal de uno o varios artistas (no copia nada)', sensible: PUBLICO, campos: { beats: r('lista', { ayuda: 'nombres o ids de archivos o carpetas' }), artistas: r('lista'), titulo: f('texto'), nota: f('texto'), descargar: f('bool') } },
  'beats.editar_envio': { que: 'Cambia un envío', sensible: PUBLICO, campos: { envio: r('texto'), titulo: f('texto'), nota: f('texto', { nulo: true }), descargar: f('bool'), añadir_artistas: f('lista'), quitar_artistas: f('lista'), añadir_beats: f('lista'), quitar_beats: f('lista') } },
  'beats.retirar_envio': { que: 'El envío deja de verse en los portales', campos: { envio: r('texto') } },
  'beats.asignar': { que: 'Reserva un beat para un artista: deja de ofrecerse a los demás', campos: { beats: r('lista'), artista: r('texto') } },
  'beats.liberar': { que: 'Quita la reserva de un beat', campos: { beats: r('lista') } },

  // Archivos del estudio
  'archivo.renombrar': { que: 'Cambia el nombre de un archivo o carpeta', campos: { archivo: r('texto', { ayuda: 'id (de ezy_buscar) o nombre' }), nombre: r('texto') } },
  'archivo.mover': { que: 'Mueve un archivo o carpeta a otra', campos: { archivo: r('texto'), a: r('texto', { ayuda: 'id de carpeta, «Artista» o «Artista/Proyecto»' }) } },
  'archivo.caducidad': { que: 'Cuándo va solo a la papelera; null = nunca', campos: { archivo: r('texto'), fecha: r('fecha', { nulo: true }) } },
  'archivo.papelera': { que: 'A la papelera de Drive (30 días)', sensible: 'elimina un archivo', campos: { archivo: r('texto') } },
  'carpeta.crear': { que: 'Carpeta nueva', campos: { en: r('texto', { ayuda: 'id, «Artista» o «Artista/Proyecto»' }), nombre: r('texto') } },

  // Calendario del estudio y pagos de la plataforma
  'evento.crear': { que: 'Evento en el calendario del estudio', campos: { titulo: r('texto'), fecha: r('fecha'), hora: f('hora', { ayuda: 'sin hora = todo el día' }), minutos: f('numero', { ayuda: 'por defecto 60' }), hasta: f('fecha', { ayuda: 'último día, si dura varios' }), descripcion: f('texto') } },
  'evento.editar': { que: 'Cambia un evento', campos: { evento: r('texto', { ayuda: 'id o título' }), titulo: f('texto'), fecha: f('fecha'), hora: f('hora'), minutos: f('numero'), descripcion: f('texto', { nulo: true }) } },
  'evento.eliminar': { que: 'Quita un evento', sensible: 'elimina un evento', campos: { evento: r('texto') } },
  'pago.crear': { que: 'Pago en la página Pagos (no en la contabilidad de Vida)', campos: { artista: r('texto'), importe: r('numero'), concepto: f('texto'), fecha: f('fecha'), estado: f('enum', { valores: de(ESTADOS_PAGO) }), metodo: f('enum', { valores: de(METODOS_PAGO) }), proyecto: f('texto') } },
  'pago.editar': { que: 'Cambia un pago', campos: { pago: r('texto', { ayuda: 'id' }), importe: f('numero'), concepto: f('texto'), fecha: f('fecha'), estado: f('enum', { valores: de(ESTADOS_PAGO) }), metodo: f('enum', { valores: de(METODOS_PAGO) }) } },
  'pago.eliminar': { que: 'Quita un pago', sensible: 'elimina un pago', campos: { pago: r('texto') } },

  // Instagram @ezyprods
  'instagram.programar': { que: 'Programa una publicación con un vídeo definitivo de Edición o con archivos de Drive', sensible: IG, campos: { video: f('texto', { ayuda: 'vídeo definitivo de Edición (el PC lo sube)' }), archivos: f('lista', { ayuda: 'ids o nombres de Drive: MP4 o JPG' }), formato: f('enum', { valores: de(FORMATOS_IG), ayuda: 'por defecto reel' }), cuando: r('fechahora', { ayuda: '«AAAA-MM-DDTHH:MM», hora de Madrid' }), texto: f('texto'), primer_comentario: f('texto'), colaboradores: f('lista'), titulo: f('texto', { ayuda: 'solo para reconocerla en la agenda' }), artista: f('texto'), reel_de_prueba: f('bool'), borrar: f('fechahora') } },
  'instagram.editar': { que: 'Cambia una publicación aún sin publicar', sensible: IG, campos: { publicacion: r('texto', { ayuda: 'id o título' }), cuando: f('fechahora'), texto: f('texto'), primer_comentario: f('texto', { nulo: true }), colaboradores: f('lista'), titulo: f('texto') } },
  'instagram.cancelar': { que: 'La publicación no sale (se puede reactivar)', campos: { publicacion: r('texto') } },
  'instagram.reactivar': { que: 'Vuelve a programar una cancelada o fallida', sensible: IG, campos: { publicacion: r('texto'), cuando: r('fechahora') } },

  // Edición de vídeo (estudio Edcion, en el PC de casa)
  'video.preparar': { que: 'Deja lista la carpeta en «1 Nuevos» con su FICHA rellena, antes de grabar', campos: { nombre: r('texto'), marca: r('enum', { valores: MARCAS_VIDEO }), formato: r('texto', { ayuda: 'BEATS, MEZCLA…' }), ficha: f('objeto', { ayuda: '{ "Tramo": "0:20 → 1:07" } con los nombres de la plantilla' }), notas: f('texto') } },
  'video.ficha': { que: 'Rellena o corrige líneas de la FICHA de un vídeo nuevo o en curso', campos: { video: r('texto'), ficha: r('objeto') } },
  'video.cambios': { que: 'Pide cambios sobre la entrega que está para revisar. Quedan en PEDIDOS.md para la próxima sesión de edición', campos: { video: r('texto'), cambios: r('lista') } },
  'video.nota': { que: 'Añade una línea a las notas de un vídeo en curso', campos: { video: r('texto'), texto: r('texto') } },
  'video.enlace': { que: 'Sube a Drive (privado, 7 días) la última entrega o el definitivo, para verlo en el móvil. El enlace sale en la respuesta', sinDeshacer: true, campos: { video: r('texto') } },
  'video.definitivo': { que: 'Archiva el vídeo como definitivo en «3 Editados/…/No Subidos»', sensible: 'cierra la edición; solo si Pablo ha dicho que ESTA versión es la definitiva', sinDeshacer: true, campos: { video: r('texto'), version: r('texto', { ayuda: '«v2», la que ha visto' }) } },
};

export const GRUPOS: Record<string, string[]> = {
  artistas: ['artista', 'proyecto', 'campaña'], matrices: ['matriz'], portal: ['portal', 'preview'], beats: ['beats'], archivos: ['archivo', 'carpeta'],
  agenda: ['evento', 'pago'], instagram: ['instagram'], edicion: ['video'],
};

/** Fecha principal de cada acción, para comprobar el día de la semana si viene `dia`. */
const FECHAS_CON_DIA = ['fecha', 'cuando', 'entrega', 'lanzamiento'];
export const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

// ── Texto y fechas ───────────────────────────────────────────────────────────
export const norm = (t: unknown) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** Clave de un campo o acción: se admite «anadir_nota» o «campana.guardar» sin eñe. */
const clave = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function hoyMadrid(ahora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);
}
export function fechaValida(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
export const diaSemana = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay();
/** «mié 23/12/2026»: con el día de la semana, para que un error de fecha salte a la vista. */
export function fechaES(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][diaSemana(iso)]} ${d}/${m}/${y}${iso.length > 10 ? ` ${iso.slice(11, 16)}` : ''}`;
}
/** Hora de Madrid «AAAA-MM-DDTHH:MM» → instante ISO en UTC. */
export function madridAIso(local: string): string {
  const utc = Date.parse(`${local.slice(0, 16)}:00Z`);
  const desfase = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(t).map(x => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - t;
  };
  return new Date(utc - desfase(utc - desfase(utc))).toISOString();
}
export function isoAMadrid(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function leerFecha(v: unknown): string | null {
  const s = String(v).trim();
  const es = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  const iso = es ? `${es[3]}-${es[2].padStart(2, '0')}-${es[1].padStart(2, '0')}` : s;
  return fechaValida(iso) ? iso : null;
}
function leerHora(v: unknown): string | null {
  const m = /^(\d{1,2})[:.h](\d{2})$/.exec(String(v).trim());
  return m && +m[1] < 24 && +m[2] < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}
function leerNumero(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[€\s]/g, '').replace(/eur(os)?$/i, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return s && Number.isFinite(Number(s)) ? Number(s) : null;
}

// ── Validación ───────────────────────────────────────────────────────────────
function valorDe(campo: Campo, v: unknown): { valor: unknown } | { error: string } {
  if (v === null) return campo.nulo ? { valor: null } : { error: 'no se puede vaciar' };
  const opcion = (x: unknown) => campo.valores!.find(o => norm(o) === norm(x));
  switch (campo.t) {
    case 'texto': {
      if (typeof v !== 'string' && typeof v !== 'number') return { error: 'tiene que ser un texto' };
      const s = String(v).trim();
      if (!s) return campo.nulo ? { valor: null } : { error: 'está vacío' };
      return s.length > 5000 ? { error: 'es demasiado largo (máximo 5000)' } : { valor: s };
    }
    case 'numero': { const n = leerNumero(v); return n === null ? { error: `«${v}» no es un número` } : { valor: n }; }
    case 'bool': return typeof v === 'boolean' ? { valor: v } : ['si', 'true'].includes(norm(v)) ? { valor: true } : ['no', 'false'].includes(norm(v)) ? { valor: false } : { error: 'tiene que ser true o false' };
    case 'fecha': { const d = leerFecha(v); return d ? { valor: d } : { error: `«${v}» no es una fecha AAAA-MM-DD` }; }
    case 'hora': { const h = leerHora(v); return h ? { valor: h } : { error: `«${v}» no es una hora HH:MM` }; }
    case 'fechahora': {
      const [d, h] = String(v).trim().split(/[T ]/);
      const fecha = leerFecha(d), hora = h ? leerHora(h.slice(0, 5)) : null;
      return fecha && hora ? { valor: `${fecha}T${hora}` } : { error: `«${v}» no es «AAAA-MM-DDTHH:MM»` };
    }
    case 'enum': { const o = opcion(v); return o ? { valor: o } : { error: `«${v}» no vale; opciones: ${campo.valores!.join(', ')}` }; }
    case 'lista': case 'enums': {
      const items = (Array.isArray(v) ? v : [v]).map(x => String(typeof x === 'object' ? '' : x).trim());
      if (items.some(x => !x)) return { error: 'la lista tiene elementos vacíos' };
      if (items.length > 200) return { error: 'la lista es demasiado larga' };
      if (campo.t === 'lista') return { valor: [...new Set(items)] };
      const mala = items.find(x => !opcion(x));
      return mala ? { error: `«${mala}» no vale; opciones: ${campo.valores!.join(', ')}` } : { valor: [...new Set(items.map(x => opcion(x)))] };
    }
    case 'objeto': {
      if (typeof v !== 'object' || Array.isArray(v)) return { error: 'tiene que ser { "campo": "valor" }' };
      const pares = Object.entries(v as object).map(([k, x]) => [k.trim(), String(x ?? '').trim()]);
      return pares.length && pares.every(([k]) => k) ? { valor: Object.fromEntries(pares) } : { error: 'está vacío' };
    }
  }
}

/** Una línea con los campos de una acción, tal como la lee Claude. `*` = obligatorio. */
export function describirAccion(nombre: string): string {
  const a = CATALOGO[nombre];
  const campos = Object.entries(a.campos).map(([k, c]) => {
    const tipo = c.valores ? c.valores.join('|') : c.t === 'texto' ? '' : c.t;
    const det = [tipo && (c.t === 'enums' ? `lista de ${tipo}` : tipo), c.nulo && 'null=vaciar', c.ayuda].filter(Boolean).join('; ');
    return `${k}${c.req ? '*' : ''}${det ? ` (${det})` : ''}`;
  });
  return `${nombre}${a.sensible ? ' ⚠️' : ''}${a.sinDeshacer ? ' (no se deshace)' : ''}: ${a.que}. Campos: ${campos.join(', ')}`;
}

function validarAccion(cruda: unknown, n: number): { accion: AccionPedida } | { error: string } {
  const donde = `Acción ${n}`;
  if (!cruda || typeof cruda !== 'object' || Array.isArray(cruda)) return { error: `${donde}: no es un objeto` };
  const { accion: pedida, dia, ...resto } = cruda as Record<string, unknown>;
  const nombre = Object.keys(CATALOGO).find(k => clave(k) === clave(String(pedida ?? '')));
  if (!nombre) {
    const grupo = clave(String(pedida ?? '')).split('.')[0];
    const parecidas = Object.keys(CATALOGO).filter(k => clave(k).startsWith(`${grupo}.`));
    return { error: `${donde}: «${pedida ?? '(sin accion)'}» no existe. ${parecidas.length ? `De ese grupo hay: ${parecidas.join(', ')}` : `Hay: ${Object.keys(CATALOGO).join(', ')}`}` };
  }
  const { campos } = CATALOGO[nombre];
  const out: AccionPedida = { accion: nombre };
  const errores: string[] = [];
  for (const [k, v] of Object.entries(resto)) {
    const campo = Object.keys(campos).find(c => clave(c) === clave(k));
    if (!campo) { errores.push(`no tiene el campo «${k}»`); continue; }
    if (v === undefined) continue;
    const res = valorDe(campos[campo], v);
    if ('error' in res) errores.push(`«${campo}» ${res.error}`); else out[campo] = res.valor;
  }
  for (const [k, c] of Object.entries(campos)) if (c.req && out[k] === undefined && !(k in resto)) errores.push(`falta «${k}»`);
  if (dia !== undefined) {
    const campoFecha = FECHAS_CON_DIA.find(k => typeof out[k] === 'string');
    const real = campoFecha && DIAS[diaSemana(out[campoFecha] as string)];
    if (real && !real.startsWith(norm(dia).slice(0, 3))) errores.push(`el ${fechaES((out[campoFecha!] as string).slice(0, 10))} no es ${dia}`);
  }
  if (errores.length) return { error: `${donde} (${nombre}): ${errores.join('; ')}.\n  ${describirAccion(nombre)}` };
  return { accion: out };
}

// ── Lectura del bloque ───────────────────────────────────────────────────────
/** Objetos JSON equilibrados que hay dentro de un texto cualquiera. */
function objetosEn(texto: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] !== '{') continue;
    let prof = 0, cadena = false, escape = false;
    for (let j = i; j < texto.length; j++) {
      const c = texto[j];
      if (cadena) { if (escape) escape = false; else if (c === '\\') escape = true; else if (c === '"') cadena = false; continue; }
      if (c === '"') cadena = true;
      else if (c === '{') prof++;
      else if (c === '}' && --prof === 0) { out.push(texto.slice(i, j + 1)); i = j; break; }
    }
  }
  return out;
}

/** Lee un bloque de un texto (respuesta entera copiada, con o sin vallas ```) o de un objeto. */
export function leerBloque(entrada: unknown): { bloque: Bloque } | { error: string } {
  let obj: unknown = entrada;
  if (typeof entrada === 'string') {
    const t = entrada.replace(/^\uFEFF/, '');
    const rectas = (s: string) => s.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'");
    const crudo = objetosEn(t).find(o => /"(ezy|acciones)"\s*:/.test(o)) ?? objetosEn(rectas(t)).find(o => /"(ezy|acciones)"\s*:/.test(o));
    if (!crudo) return { error: 'Ahí no hay ningún bloque de Claude para EZY (empieza por { "ezy": 1, … }).' };
    try { obj = JSON.parse(crudo); } catch (e) { return { error: `El bloque no es un JSON válido: ${(e as Error).message}` }; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { error: 'El bloque no es un objeto JSON.' };
  const b = obj as Record<string, unknown>;
  if (b.vudu !== undefined) return { error: 'Este bloque es para el panel de Vudú, no para EZY.' };
  if (b.ezy !== undefined && Number(b.ezy) !== VERSION) return { error: `Versión de bloque no admitida (${b.ezy}); es la ${VERSION}.` };
  const id = typeof b.id === 'string' ? b.id.trim() : '';
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{3,79}$/u.test(id)) return { error: 'Falta un «id» único y corto, p. ej. "radiobellakeo-2026-12-23-a".' };
  if (!Array.isArray(b.acciones) || !b.acciones.length) return { error: 'El bloque no tiene «acciones».' };
  if (b.acciones.length > MAX_ACCIONES) return { error: `Como mucho ${MAX_ACCIONES} acciones por bloque: divídelo.` };
  const acciones: AccionPedida[] = [];
  const errores: string[] = [];
  b.acciones.forEach((a, i) => { const v = validarAccion(a, i + 1); if ('error' in v) errores.push(v.error); else acciones.push(v.accion); });
  if (errores.length) return { error: errores.join('\n') };
  return { bloque: { id: id.normalize('NFC'), resumen: typeof b.resumen === 'string' ? b.resumen.trim().slice(0, 300) : '', prueba: b.prueba === true, acciones } };
}

/** Guía completa (o de un grupo) para Claude, generada del catálogo. */
export function guiaLenguaje(grupo?: string): string {
  const prefijos = grupo && GRUPOS[clave(grupo)];
  const nombres = Object.keys(CATALOGO).filter(k => !prefijos || prefijos.includes(k.split('.')[0]));
  return [
    `LENGUAJE EZY v${VERSION}${prefijos ? ` · ${grupo}` : ''}`,
    '{ "ezy": 1, "id": "tema-AAAA-MM-DD-a", "resumen": "qué hace, en una línea", "acciones": [ { "accion": "…", … } ] }',
    '- id: único. Repetir uno ya aplicado no hace nada (así un reintento nunca duplica); para otra cosa, id nuevo.',
    '- "prueba": true enseña lo que pasaría sin tocar nada.',
    '- Es todo o nada: si una acción falla, no se aplica ninguna.',
    '- Artistas, proyectos, canciones, fases y archivos van por su nombre (sin importar tildes ni mayúsculas) o por id. Si hay dudas, el error dice las opciones.',
    '- Lo creado en una acción se puede usar por su nombre en las siguientes del mismo bloque.',
    '- Fechas AAAA-MM-DD, horas HH:MM de Madrid, importes en euros. "dia": "lunes" (opcional) comprueba que la fecha cae en ese día.',
    '- ⚠️ = hace falta el sí de Pablo: la primera llamada devuelve el resumen y un código para confirmar.',
    `- Grupos: ${Object.keys(GRUPOS).join(', ')}.`,
    '',
    ...nombres.map(describirAccion),
  ].join('\n');
}

/** «1 beat», «3 beats», «1 canción», «2 canciones» */
export const cuantos = (n: number, uno: string, varios = `${uno}s`) => `${n} ${n === 1 ? uno : varios}`;
