import { randomUUID } from 'node:crypto';
import { defaultArtistConfig, defaultProjectConfig } from '@/lib/defaults';
import type { ArtistConfig, EzyConfig, Project, ServiceType, WorkSession } from '@/types';
import { ESTADOS_PROYECTO, fechaES, isoAMadrid, madridAIso, norm, SERVICIOS, TIPOS_PROYECTO, cuantos } from '../lenguaje';
import { elegir, falla, type Pasada } from '../pasada';
import { corto, enumerar, lista, poner, txt, type Hacer } from './tipos';

const clave = <T extends Record<string, string>>(mapa: T, v: unknown) => mapa[v as keyof T];
const nombreCarpeta = (v: unknown) => {
  const s = String(v).trim();
  if (s.startsWith('00_') || s.startsWith('.')) falla(`«${s}» no vale: los nombres que empiezan por 00_ o punto son internos`);
  return s;
};
const conNota = (vieja: string | undefined, nueva: string, p: Pasada) => [vieja?.trim(), `${fechaES(isoAMadrid(p.iso)).slice(0, 14)}: ${nueva}`].filter(Boolean).join('\n');

function datosArtista(c: ArtistConfig, a: Record<string, unknown>) {
  poner(c, 'genre', a.genero);
  poner(c, 'email', a.email);
  poner(c, 'phone', a.telefono);
  poner(c, 'instagram', a.instagram === undefined ? undefined : a.instagram && String(a.instagram).replace(/^@/, ''));
  poner(c, 'tags', a.etiquetas);
  poner(c, 'services', a.servicios && lista(a.servicios).map(s => clave(SERVICIOS, s) as ServiceType));
  poner(c, 'notes', a.notas);
}

/** Ficha del artista en sus dos sitios (la suya y el índice), como hace la web. */
async function guardarArtista(p: Pasada, c: ArtistConfig) {
  c.updatedAt = p.iso;
  const indice = await p.doc<ArtistConfig[]>(p.acceso.raiz, 'ezy_artists_db.json', []);
  const i = indice.findIndex(x => x.id === c.id);
  if (i === -1) indice.push(structuredClone(c)); else indice[i] = structuredClone(c);
}

const crearArtista: Hacer = async (p, a) => {
  const nombre = nombreCarpeta(a.nombre);
  const ya = p.artistas().find(x => norm(x.name) === norm(nombre));
  if (ya) falla(`el artista «${ya.name}» ya existe; para cambiarlo usa artista.editar`);
  const id = p.nuevaCarpeta(nombre, p.acceso.raiz);
  const c = await p.doc<ArtistConfig>(id, 'artist_config.json', {} as ArtistConfig);
  Object.assign(c, defaultArtistConfig(id, nombre, p.iso));
  datosArtista(c, a);
  await guardarArtista(p, c);
  return `Artista nuevo: ${nombre}`;
};

const editarArtista: Hacer = async (p, a) => {
  const f = p.artista(a.artista);
  const c = await p.doc<ArtistConfig>(f.id, 'artist_config.json', defaultArtistConfig(f.id, f.name, f.createdTime));
  const antes = structuredClone(c);
  datosArtista(c, a);
  if (a.añadir_etiquetas) c.tags = [...new Set([...(c.tags || []), ...lista(a.añadir_etiquetas)])];
  if (a.quitar_etiquetas) { const fuera = lista(a.quitar_etiquetas).map(norm); c.tags = (c.tags || []).filter(t => !fuera.includes(norm(t))); }
  if (a.añadir_nota) c.notes = conNota(c.notes, txt(a.añadir_nota)!, p);
  if (a.estado) c.status = a.estado === 'archivado' ? 'archived' : 'active';
  c.name = f.name;
  if (a.nombre) {
    const nombre = nombreCarpeta(a.nombre);
    if (p.artistas().some(x => x.id !== f.id && norm(x.name) === norm(nombre))) falla(`ya hay otro artista «${nombre}»`);
    c.name = nombre;
    if (nombre !== f.name) p.cambiarArchivo({ id: f.id, nombre: f.name, padre: f.parent }, { nombre });
  }
  const cambios = Object.keys({ ...antes, ...c }).filter(k => JSON.stringify(antes[k as keyof ArtistConfig]) !== JSON.stringify(c[k as keyof ArtistConfig]));
  if (!cambios.length && c.name === f.name) falla('no has dicho qué cambiar (o ya está así)');
  await guardarArtista(p, c);
  return `Ficha de ${f.name}: ${enumerar(cambios.map(k => NOMBRES[k] ?? k))}${c.name !== f.name ? ` (ahora «${c.name}»)` : ''}`;
};
const NOMBRES: Record<string, string> = { name: 'nombre', genre: 'género', email: 'email', phone: 'teléfono', instagram: 'Instagram', tags: 'etiquetas', services: 'servicios', notes: 'notas', status: 'estado', title: 'título', type: 'tipo', deliveryDate: 'entrega', releaseDate: 'lanzamiento', budget: 'presupuesto', requirePaymentForDownload: 'descarga tras el pago' };

const eliminarArtista: Hacer = async (p, a) => {
  const f = p.artista(a.artista);
  const proyectos = p.proyectosDe(f.id).length;
  p.cambiarArchivo({ id: f.id, nombre: f.name, padre: f.parent }, { papelera: true });
  const indice = await p.doc<ArtistConfig[]>(p.acceso.raiz, 'ezy_artists_db.json', []);
  const i = indice.findIndex(x => x.id === f.id);
  if (i !== -1) indice.splice(i, 1);
  return `ELIMINAR el artista ${f.name} y toda su carpeta (${proyectos} proyectos) → papelera`;
};

// ── Proyectos ────────────────────────────────────────────────────────────────
const leerProyecto = async (p: Pasada, a: Record<string, unknown>) => {
  const { proyecto, artista } = p.proyecto(a.proyecto, a.artista);
  const c = await p.doc<Project>(proyecto.id, 'project_config.json', defaultProjectConfig(proyecto.id, artista.id, proyecto.name, proyecto.createdTime));
  c.title = proyecto.name; // manda la carpeta
  return { f: proyecto, artista, c };
};

const crearProyecto: Hacer = async (p, a) => {
  const artista = p.artista(a.artista);
  const titulo = nombreCarpeta(a.titulo);
  const ya = p.proyectosDe(artista.id).find(x => norm(x.name) === norm(titulo));
  if (ya) falla(`${artista.name} ya tiene el proyecto «${ya.name}»; para cambiarlo usa proyecto.editar`);
  const id = p.nuevaCarpeta(titulo, artista.id);
  const c = await p.doc<Project>(id, 'project_config.json', {} as Project);
  Object.assign(c, defaultProjectConfig(id, artista.id, titulo, p.iso));
  if (a.tipo) c.type = clave(TIPOS_PROYECTO, a.tipo) as Project['type'];
  poner(c, 'deliveryDate', a.entrega);
  poner(c, 'releaseDate', a.lanzamiento);
  poner(c, 'notes', a.notas);
  return `Proyecto nuevo: ${artista.name}/${titulo}${a.entrega ? `, entrega ${fechaES(txt(a.entrega)!)}` : ''}${a.lanzamiento ? `, sale el ${fechaES(txt(a.lanzamiento)!)}` : ''}`;
};

const editarProyecto: Hacer = async (p, a) => {
  const { f, artista, c } = await leerProyecto(p, a);
  const antes = structuredClone(c);
  if (a.tipo) c.type = clave(TIPOS_PROYECTO, a.tipo) as Project['type'];
  if (a.estado) c.status = clave(ESTADOS_PROYECTO, a.estado) as Project['status'];
  poner(c, 'deliveryDate', a.entrega);
  poner(c, 'releaseDate', a.lanzamiento);
  poner(c, 'budget', a.presupuesto);
  poner(c, 'notes', a.notas);
  if (a.añadir_nota) c.notes = conNota(c.notes, txt(a.añadir_nota)!, p);
  poner(c, 'requirePaymentForDownload', a.descargar_solo_si_paga);
  if (a.titulo) {
    const titulo = nombreCarpeta(a.titulo);
    if (p.proyectosDe(artista.id).some(x => x.id !== f.id && norm(x.name) === norm(titulo))) falla(`${artista.name} ya tiene otro proyecto «${titulo}»`);
    if (titulo !== f.name) p.cambiarArchivo({ id: f.id, nombre: f.name, padre: f.parent }, { nombre: titulo });
    c.title = titulo;
  }
  const cambios = Object.keys({ ...antes, ...c }).filter(k => JSON.stringify(antes[k as keyof Project]) !== JSON.stringify(c[k as keyof Project]));
  if (!cambios.length) falla('no has dicho qué cambiar (o ya está así)');
  c.updatedAt = p.iso;
  const fechas = [a.entrega && `entrega ${fechaES(txt(a.entrega)!)}`, a.lanzamiento && `sale el ${fechaES(txt(a.lanzamiento)!)}`, a.estado && `estado ${a.estado}`].filter(Boolean);
  return `Proyecto ${artista.name}/${f.name}: ${enumerar(cambios.map(k => NOMBRES[k] ?? k))}${fechas.length ? ` (${fechas.join(', ')})` : ''}`;
};

const sesion: Hacer = async (p, a) => {
  const { proyecto, artista } = p.proyecto(a.proyecto, a.artista);
  const m = /^(?:(\d{1,2})\s*h)?\s*(?:(\d{1,3})\s*m(?:in)?)?$/i.exec(txt(a.duracion)!.replace(/oras?|inutos?|y/gi, ''));
  const minutos = m ? Number(m[1] || 0) * 60 + Number(m[2] || 0) : 0;
  if (!minutos) falla(`«${a.duracion}» no es una duración como «2h 30m»`);
  const tablero = await p.doc<{ groups: unknown[]; workSessions?: WorkSession[] }>(proyecto.id, 'tasks.json', { groups: [] });
  if (Array.isArray(tablero)) falla('ese proyecto tiene un tablero antiguo: ábrelo una vez en la web y guarda la sesión allí');
  const duration = minutos >= 60 ? `${Math.floor(minutos / 60)}h ${minutos % 60}m` : `${minutos}m`;
  const date = a.fecha ? madridAIso(`${a.fecha}T12:00`) : p.iso;
  tablero.workSessions = [{ id: randomUUID(), date, duration, description: txt(a.descripcion) ?? 'Sesión de trabajo' }, ...(tablero.workSessions || [])];
  return `Sesión de ${duration} en ${artista.name}/${proyecto.name}${a.descripcion ? `: ${corto(txt(a.descripcion)!)}` : ''}`;
};

const eliminarProyecto: Hacer = async (p, a) => {
  const { proyecto, artista } = p.proyecto(a.proyecto, a.artista);
  const dentro = (await p.acceso.contenido(proyecto.id)).filter(x => x.mime !== 'application/json').length;
  p.cambiarArchivo({ id: proyecto.id, nombre: proyecto.name, padre: proyecto.parent }, { papelera: true });
  return `ELIMINAR el proyecto ${artista.name}/${proyecto.name} (${dentro} elementos dentro) → papelera`;
};

// ── Campañas ─────────────────────────────────────────────────────────────────
const guardarCampana: Hacer = async (p, a) => {
  const artista = p.artista(a.artista);
  const cfg = await p.doc<EzyConfig>(artista.id, 'ezy-config.json', { campaigns: [] });
  let c = cfg.campaigns.find(x => norm(x.name) === norm(a.nombre));
  const nueva = !c;
  if (!c) cfg.campaigns.push(c = { id: randomUUID(), name: txt(a.nombre)!, type: 'album', driveFolderIds: [], color: 'purple', createdAt: p.iso });
  if (a.tipo) c.type = a.tipo as 'album' | 'singles';
  poner(c, 'description', a.descripcion);
  if (a.proyectos) c.driveFolderIds = lista(a.proyectos).map(x => p.proyecto(x, artista.id).proyecto.id);
  return `Campaña ${nueva ? 'nueva' : ''} «${c.name}» de ${artista.name}: ${cuantos(c.driveFolderIds.length, 'proyecto')}`.replace('  ', ' ');
};
const eliminarCampana: Hacer = async (p, a) => {
  const artista = p.artista(a.artista);
  const cfg = await p.doc<EzyConfig>(artista.id, 'ezy-config.json', { campaigns: [] });
  const c = elegir('campaña', txt(a.nombre)!, cfg.campaigns, x => x.name, x => x.id);
  cfg.campaigns = cfg.campaigns.filter(x => x !== c);
  return `Quitar la campaña «${c.name}» de ${artista.name} (los proyectos no se tocan)`;
};

export const artistas: Record<string, Hacer> = {
  'artista.crear': crearArtista, 'artista.editar': editarArtista, 'artista.eliminar': eliminarArtista,
  'proyecto.crear': crearProyecto, 'proyecto.editar': editarProyecto, 'proyecto.sesion': sesion, 'proyecto.eliminar': eliminarProyecto,
  'campaña.guardar': guardarCampana, 'campaña.eliminar': eliminarCampana,
};
