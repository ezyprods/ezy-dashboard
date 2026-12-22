import { newId, resolveSendBeats, type LibraryNode } from '@/lib/beatLibrary';
import { completePortalModules, defaultPortalConfig } from '@/lib/defaults';
import type { BeatLibraryDb, BeatSend, PortalConfig, PortalMessage, PortalToolId, Release } from '@/types';
import { APARTADOS_PORTAL, HERRAMIENTAS_PORTAL, norm, cuantos } from '../lenguaje';
import { elegir, falla, type Pasada } from '../pasada';
import { corto, enumerar, lista, poner, txt, type Hacer } from './tipos';

// ── Portal del artista ───────────────────────────────────────────────────────
const editarPortal: Hacer = async (p, a) => {
  const artista = p.artista(a.artista);
  const c = await p.doc<PortalConfig>(artista.id, 'portal_config.json', defaultPortalConfig(artista.id));
  Object.assign(c, completePortalModules(c));
  const hecho: string[] = [];
  if (a.bienvenida !== undefined) { c.welcomeMessage = txt(a.bienvenida) ?? ''; hecho.push(a.bienvenida ? `bienvenida «${corto(txt(a.bienvenida)!)}»` : 'sin bienvenida'); }
  for (const [campo, visible] of [['mostrar', true], ['ocultar', false]] as const) {
    if (!a[campo]) continue;
    for (const nombre of lista(a[campo])) {
      const tipo = APARTADOS_PORTAL[nombre as keyof typeof APARTADOS_PORTAL];
      const m = c.modules!.find(x => x.type === tipo);
      if (m) m.isVisible = visible; else c.modules!.push({ id: tipo, type: tipo, isVisible: visible, order: c.modules!.length });
    }
    hecho.push(`${visible ? 'se ve' : 'oculto'}: ${enumerar(lista(a[campo]))}`);
  }
  const ocultos = new Set(c.hiddenProjectIds || []);
  for (const x of lista(a.ocultar_proyectos)) { const { proyecto } = p.proyecto(x, artista.id); ocultos.add(proyecto.id); hecho.push(`oculto ${proyecto.name}`); }
  for (const x of lista(a.mostrar_proyectos)) { const { proyecto } = p.proyecto(x, artista.id); ocultos.delete(proyecto.id); hecho.push(`se ve ${proyecto.name}`); }
  if (a.ocultar_proyectos || a.mostrar_proyectos) c.hiddenProjectIds = [...ocultos];
  if (a.herramientas) {
    const ids = lista(a.herramientas).map(h => HERRAMIENTAS_PORTAL[h as keyof typeof HERRAMIENTAS_PORTAL] as PortalToolId);
    c.enableTools = ids.length > 0;
    if (ids.length) c.allowedTools = ids;
    hecho.push(ids.length ? `herramientas: ${enumerar(lista(a.herramientas))}` : 'sin herramientas');
  }
  if (!hecho.length) falla('no has dicho qué cambiar');
  return `Portal de ${artista.name}: ${hecho.join('; ')}`;
};

const buzon = (p: Pasada, id: string) => p.doc<{ feedback: PortalMessage[] }>(id, 'portal_feedback.json', { feedback: [] });

const responder: Hacer = async (p, a) => {
  const artista = p.artista(a.artista);
  const b = await buzon(p, artista.id);
  const original = a.responde_a ? b.feedback.find(m => m.id === a.responde_a) ?? falla(`no hay ningún mensaje ${a.responde_a} de ${artista.name}`) : null;
  if (original) original.isRead = true;
  b.feedback.unshift({
    id: newId('fb'), message: txt(a.mensaje)!.slice(0, 4000), authorName: 'Productor', fromProducer: true, replyTo: original?.id ?? null,
    trackId: original?.trackId ?? null, trackTitle: original?.trackTitle ?? null, timestamp: p.iso, isRead: true,
  });
  return `Mensaje a ${artista.name} en su portal: «${txt(a.mensaje)}»`;
};
const leido: Hacer = async (p, a) => {
  const artista = p.artista(a.artista);
  const b = await buzon(p, artista.id);
  const ids = a.mensajes ? lista(a.mensajes) : null;
  const cuales = b.feedback.filter(m => !m.isRead && !m.fromProducer && (!ids || ids.includes(m.id)));
  if (!cuales.length) falla(`${artista.name} no tiene mensajes sin leer`);
  for (const m of cuales) m.isRead = true;
  return `${cuantos(cuales.length, 'mensaje')} de ${artista.name}: leído`;
};

const editarPreview: Hacer = async (p, a) => {
  if (a.titulo === undefined && a.publica === undefined) falla('di «titulo» o «publica»');
  const artistasPosibles = a.artista ? [p.artista(a.artista)] : p.artistas();
  const carpetas = [...p.carpetas.values()];
  const opciones = artistasPosibles.flatMap(x => {
    const releases = carpetas.filter(f => f.parent === x.id && norm(f.name) === 'releases').map(f => f.id);
    return carpetas.filter(f => f.parent && releases.includes(f.parent)).map(f => ({ f, artista: x }));
  });
  const { f, artista } = elegir('preview', txt(a.preview)!, opciones, o => o.f.name, o => o.f.id, o => `${o.artista.name}/${o.f.name}`);
  const c = await p.doc<Release | Record<string, never>>(f.id, 'release_config.json', {}) as Release;
  if (!c.id) falla(`«${f.name}» no es una preview de la plataforma`);
  poner(c, 'title', a.titulo);
  poner(c, 'isPublic', a.publica);
  c.updatedAt = p.iso;
  return `Preview «${f.name}» de ${artista.name}: ${[a.titulo && `ahora «${a.titulo}»`, a.publica === true && 'visible en su portal', a.publica === false && 'oculta'].filter(Boolean).join(', ')}`;
};

// ── Beats ────────────────────────────────────────────────────────────────────
async function biblioteca(p: Pasada) {
  const { raiz, indice } = await p.biblioteca();
  const db = await p.doc<BeatLibraryDb>(raiz, 'beat_library.json', { version: 1, sends: [], assignments: [] });
  const nodo = (ref: string): LibraryNode => {
    const partes = ref.split('/').map(x => x.trim()).filter(Boolean);
    let opciones = [...indice.values()];
    for (const parte of partes.slice(0, -1)) {
      const madre = elegir('carpeta de beats', parte, opciones.filter(n => n.isFolder), n => n.name, n => n.id);
      opciones = [...indice.values()].filter(n => n.parentId === madre.id);
    }
    const buscado = partes.at(-1) ?? ref;
    return elegir('beat o carpeta', buscado, opciones, n => (n.isFolder || /\.\w{2,5}$/.test(buscado) ? n.name : n.name.replace(/\.\w{2,5}$/, '')), n => n.id, n => `${indice.get(n.parentId)?.name ?? 'Proyectos personales'}/${n.name}`);
  };
  return { raiz, indice, db, nodo };
}
const mismos = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x));

const enviar: Hacer = async (p, a) => {
  const { indice, db, nodo } = await biblioteca(p);
  const nodos = lista(a.beats).map(nodo);
  const artistas = lista(a.artistas).map(x => p.artista(x));
  const itemIds = [...new Set(nodos.map(n => n.id))];
  // Igual que la web: el mismo contenido no se envía dos veces, se añaden los artistas
  let envio = db.sends.find(s => mismos(s.itemIds, itemIds));
  const ampliado = !!envio;
  if (!envio) {
    envio = { id: newId('snd'), title: txt(a.titulo) ?? nodos[0].name.replace(/\.\w{2,5}$/, ''), itemIds, artistIds: [], allowDownload: a.descargar !== false, createdAt: p.iso, updatedAt: p.iso } satisfies BeatSend;
    db.sends.unshift(envio);
  }
  envio.artistIds = [...new Set([...envio.artistIds, ...artistas.map(x => x.id)])];
  if (ampliado) { poner(envio, 'title', a.titulo); poner(envio, 'allowDownload', a.descargar); }
  poner(envio, 'note', a.nota);
  envio.updatedAt = p.iso;
  const n = resolveSendBeats(envio, indice, new Set(db.assignments.map(x => x.fileId))).length;
  if (!n) falla('ahí no hay ningún beat que enseñar (vacío o todo reservado)');
  return `${ampliado ? 'Ampliar el envío' : 'Enviar'} «${envio.title}» (${cuantos(n, 'beat')}${envio.allowDownload ? ', con descarga' : ', solo escuchar'}) al portal de ${enumerar(artistas.map(x => x.name))}`;
};
const editarEnvio: Hacer = async (p, a) => {
  const { db, nodo, indice } = await biblioteca(p);
  const s = elegir('envío', txt(a.envio)!, db.sends, x => x.title, x => x.id);
  const viejo = s.title;
  poner(s, 'title', a.titulo);
  poner(s, 'note', a.nota);
  poner(s, 'allowDownload', a.descargar);
  const cambia = (ids: string[], mas: string[], menos: string[]) => [...new Set([...ids, ...mas])].filter(x => !menos.includes(x));
  s.artistIds = cambia(s.artistIds, lista(a.añadir_artistas).map(x => p.artista(x).id), lista(a.quitar_artistas).map(x => p.artista(x).id));
  s.itemIds = cambia(s.itemIds, lista(a.añadir_beats).map(x => nodo(x).id), lista(a.quitar_beats).map(x => nodo(x).id));
  if (!s.artistIds.length || !s.itemIds.length) falla('se quedaría sin artistas o sin beats: usa beats.retirar_envio');
  s.updatedAt = p.iso;
  return `Envío «${viejo}»: ${cuantos(resolveSendBeats(s, indice, new Set(db.assignments.map(x => x.fileId))).length, 'beat')} para ${enumerar(s.artistIds.map(x => p.carpetas.get(x)?.name ?? '¿?'))}`;
};
const retirar: Hacer = async (p, a) => {
  const { db } = await biblioteca(p);
  const s = elegir('envío', txt(a.envio)!, db.sends, x => x.title, x => x.id);
  db.sends = db.sends.filter(x => x !== s);
  return `Retirar el envío «${s.title}»: dejan de verlo ${enumerar(s.artistIds.map(x => p.carpetas.get(x)?.name ?? '¿?'))}`;
};
const asignar: Hacer = async (p, a) => {
  const { raiz, indice, db, nodo } = await biblioteca(p);
  const artista = p.artista(a.artista);
  const nodos = lista(a.beats).map(nodo);
  for (const n of nodos) {
    const de = db.assignments.find(x => x.fileId === n.id);
    if (de && de.artistId !== artista.id) p.aviso(`«${n.name}» estaba reservado para ${de.artistName}.`);
    db.assignments = [{
      id: newId('asg'), fileId: n.id, fileName: n.name, isFolder: n.isFolder, artistId: artista.id, artistName: artista.name, folderId: n.parentId,
      path: n.parentId === raiz ? '' : p.rutaDe(n.parentId).split('/').slice(1).join(' / ') || indice.get(n.parentId)?.name || '', assignedAt: p.iso,
    }, ...db.assignments.filter(x => x.fileId !== n.id)];
  }
  return `Reservado para ${artista.name}: ${enumerar(nodos.map(n => n.name))}`;
};
const liberar: Hacer = async (p, a) => {
  const { db } = await biblioteca(p);
  const fuera = lista(a.beats).map(x => elegir('beat reservado', x, db.assignments, y => y.fileName.replace(/\.\w{2,5}$/, ''), y => y.fileId, y => `${y.fileName} (${y.artistName})`));
  db.assignments = db.assignments.filter(x => !fuera.includes(x));
  return `Vuelven a estar libres: ${enumerar(fuera.map(x => `${x.fileName} (era de ${x.artistName})`))}`;
};

export const portal: Record<string, Hacer> = {
  'portal.editar': editarPortal, 'portal.responder': responder, 'portal.leido': leido, 'preview.editar': editarPreview,
  'beats.enviar': enviar, 'beats.editar_envio': editarEnvio, 'beats.retirar_envio': retirar, 'beats.asignar': asignar, 'beats.liberar': liberar,
};
