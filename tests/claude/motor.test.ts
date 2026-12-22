import { beforeEach, describe, expect, it } from 'vitest';
import { aplicar, deshacer, type Respuesta } from '@/lib/claude/motor';
import type { Matriz } from '@/lib/claude/acciones/matrices';
import type { BeatLibraryDb, PortalConfig } from '@/types';
import { bloque, estudioDePrueba } from './falso';

let t: ReturnType<typeof estudioDePrueba>;
beforeEach(() => { t = estudioDePrueba(); });
const va = (b: unknown, codigo?: string) => aplicar(b, t.e, { origen: 'conector', codigo });
const hecho = async (b: unknown) => {
  let r = await va(b);
  if (r.estado === 'confirmar') r = await va(b, r.codigo);
  if (r.estado !== 'hecho') throw new Error(JSON.stringify(r));
  return r;
};
const error = (r: Respuesta) => { if (r.estado !== 'error') throw new Error(`esperaba un error: ${JSON.stringify(r)}`); return r.error; };
const falla = async (...acciones: object[]) => { const antes = t.a.estado(); const e = error(await va(bloque(...acciones))); expect(t.a.estado()).toBe(antes); expect(t.a.escrituras).toBe(0); return e; };
const matriz = (artista: string, i = 0) => (t.a.json.get(`${artista}/matrices.json`) as { matrices: Matriz[] }).matrices[i];

describe('todo o nada', () => {
  it('si una acción falla no se toca nada y se cuentan todos los errores', async () => {
    const e = await falla({ accion: 'artista.crear', nombre: 'Nuevo' }, { accion: 'artista.editar', artista: 'Nadie', notas: 'x' }, { accion: 'proyecto.editar', proyecto: 'Dile ft. Marce', notas: 'x' });
    expect(e).toMatch(/Acción 2/); expect(e).toMatch(/Acción 3/); expect(e).toMatch(/dile1/); expect(e).toMatch(/dile2/);
  });
  it('si Google falla a mitad, vuelve atrás y se puede repetir el mismo bloque', async () => {
    const antes = t.a.estado();
    const b = bloque({ accion: 'proyecto.crear', artista: 'SAO', titulo: 'Nuevo' }, { accion: 'artista.editar', artista: 'SAO', notas: 'otra' }, { accion: 'evento.crear', titulo: 'Grabar', fecha: '2026-12-28', hora: '17:00' });
    t.a.fallaEn = 4;
    expect(error(await va(b))).toMatch(/todo está como antes/);
    const sinCarpeta = JSON.parse(antes)[1];
    expect([...t.a.json].filter(([k]) => !k.startsWith('carpeta-creada')).sort()).toEqual(sinCarpeta);
    expect([...t.a.archivos.values()].filter(x => x.id.startsWith('carpeta-creada')).every(x => x.papelera)).toBe(true);
    t.a.fallaEn = 0;
    expect((await hecho(b)).lineas).toHaveLength(3);
  });
  it('con varias escrituras a la vez, un fallo espera a las demás y no deja nada suelto', async () => {
    const antes = t.a.estado();
    const guardar = t.a.guardarJson.bind(t.a);
    t.a.guardarJson = async (...x) => { await new Promise(r => setTimeout(r, x[0] === 'sao' ? 20 : 1)); if (x[0] === 'raul' && x[1] === 'artist_config.json' && !t.a.json.has('roto')) { t.a.json.set('roto', 1); throw new Error('no'); } return guardar(...x); };
    expect(error(await va(bloque(...['SAO', 'Raúl Bagán', 'Problem'].map(artista => ({ accion: 'artista.editar', artista, notas: 'nueva' })))))).toMatch(/como antes/);
    t.a.json.delete('roto');
    const ahora = new Map(JSON.parse(t.a.estado())[1] as [string, unknown][]);
    for (const [k, v] of JSON.parse(antes)[1] as [string, unknown][]) expect(ahora.get(k)).toEqual(v);
  });
  it('repetir un bloque ya hecho no lo duplica; el mismo id con otra cosa se rechaza', async () => {
    const b = bloque({ accion: 'evento.crear', titulo: 'Ensayo', fecha: '2026-12-28' });
    await hecho(b);
    const r = await va(b);
    expect(r).toMatchObject({ estado: 'hecho', repetido: expect.any(String) });
    expect(t.a.calendario.size).toBe(1);
    expect(error(await va({ ...b, acciones: [{ accion: 'evento.crear', titulo: 'Otro', fecha: '2026-12-28' }] }))).toMatch(/id nuevo/);
  });
  it('dos llamadas iguales a la vez solo lo hacen una vez', async () => {
    const b = bloque({ accion: 'evento.crear', titulo: 'Ensayo', fecha: '2026-12-28' });
    await Promise.all([va(b), va(b)]);
    expect(t.a.calendario.size).toBe(1);
  });
  it('un bloque cortado a medias no se repite solo', async () => {
    const b = bloque({ accion: 'evento.crear', titulo: 'Ensayo', fecha: '2026-12-28' });
    await hecho(b);
    const r = t.historial.registros.get(b.id)!;
    t.historial.registros.set(b.id, { ...r, estado: 'en_curso' });
    expect(error(await va(b))).toMatch(/ahora mismo/);
    t.a.reloj = new Date(t.a.reloj.getTime() + 200_000);
    expect(error(await va(b))).toMatch(/a medias/);
  });
  it('la prueba no escribe', async () => {
    const r = await va({ ...bloque({ accion: 'artista.crear', nombre: 'Ana' }), prueba: true });
    expect(r).toMatchObject({ estado: 'ensayo', lineas: ['Artista nuevo: Ana'] });
    expect(t.a.escrituras).toBe(0); expect(t.historial.registros.size).toBe(0);
  });
});

describe('confirmación', () => {
  it('lo delicado pide el sí con un código atado a lo que se enseñó', async () => {
    const b = bloque({ accion: 'proyecto.eliminar', proyecto: 'Titerito' });
    const r = await va(b);
    if (r.estado !== 'confirmar') throw new Error(r.estado);
    expect(t.a.escrituras).toBe(0);
    expect((await va(b, 'AAAAAA')).estado).toBe('confirmar');
    t.a.mete('extra', 'Voz.wav', 'titerito', 'audio/wav');
    expect((await va(b, r.codigo)).estado).toBe('confirmar'); // ahora hay un archivo más dentro
    t.a.archivos.delete('extra');
    expect((await va(b, r.codigo)).estado).toBe('hecho');
    expect(t.a.archivos.get('titerito')!.papelera).toBe(true);
    expect((await deshacer(b.id, t.e)).ok).toBe(true);
    expect(t.a.archivos.get('titerito')!.papelera).toBe(false);
  });
});

describe('artistas y proyectos', () => {
  it('crea en cadena usando lo que acaba de crear, y deshacer lo quita', async () => {
    const b = bloque(
      { accion: 'artista.crear', nombre: 'Fajar', instagram: '@fajar', servicios: ['mezcla'] },
      { accion: 'proyecto.crear', artista: 'Fajar', titulo: 'Sola', lanzamiento: '2027-01-15' },
      { accion: 'matriz.crear', artista: 'fajar', nombre: 'Sola', canciones: ['Sola', 'Tú'], proyecto: 'Sola' },
      { accion: 'matriz.marcar', canciones: ['Tú'], fases: ['Mix'], estado: 'hecho', fecha: '2026-12-30', matriz: 'Sola' },
    );
    await hecho(b);
    const fajar = [...t.a.archivos.values()].find(x => x.nombre === 'Fajar')!, sola = [...t.a.archivos.values()].find(x => x.nombre === 'Sola')!;
    expect(sola.padre).toBe(fajar.id);
    expect(t.a.json.get(`${fajar.id}/artist_config.json`)).toMatchObject({ id: fajar.id, name: 'Fajar', instagram: 'fajar', services: ['mix'] });
    expect(matriz(fajar.id)).toMatchObject({ projectId: sola.id });
    expect(JSON.stringify([...t.a.json])).not.toContain('nueva:');
    expect(t.a.calendario.size).toBe(1);
    expect((t.a.json.get('raiz/ezy_artists_db.json') as { name: string }[]).map(x => x.name)).toEqual(['SAO', 'Fajar']);
    const r = await deshacer(b.id, t.e);
    expect(r.ok).toBe(true); expect(r.texto).not.toMatch(/⚠/);
    expect(fajar.papelera).toBe(true); expect(sola.papelera).toBe(true);
    expect((t.a.json.get('raiz/ezy_artists_db.json') as { name: string }[]).map(x => x.name)).toEqual(['SAO']);
    expect(t.a.calendario.size).toBe(0);
  });
  it('renombrar mueve la carpeta y el índice; deshacer lo devuelve sin perder lo de después', async () => {
    const b = bloque({ accion: 'artista.editar', artista: 'sao', nombre: 'SAO Oficial', añadir_nota: 'Mánager: Antonio' });
    await hecho(b);
    expect(t.a.archivos.get('sao')!.nombre).toBe('SAO Oficial');
    expect(t.a.json.get('sao/artist_config.json')).toMatchObject({ name: 'SAO Oficial', notes: expect.stringMatching(/^Grupo\n.*Antonio$/) });
    (t.a.json.get('sao/artist_config.json') as { phone: string }).phone = '600';
    const r = await deshacer(b.id, t.e);
    expect(r.texto).not.toMatch(/⚠/);
    expect(t.a.json.get('sao/artist_config.json')).toMatchObject({ name: 'SAO', notes: 'Grupo', phone: '600' });
    expect(t.a.archivos.get('sao')!.nombre).toBe('SAO');
  });
  it('no duplica nombres ni deja crear carpetas internas', async () => {
    expect(await falla({ accion: 'artista.crear', nombre: 'raul bagan' })).toMatch(/ya existe/);
    expect(await falla({ accion: 'proyecto.crear', artista: 'SAO', titulo: 'en mi' })).toMatch(/ya tiene/);
    expect(await falla({ accion: 'artista.crear', nombre: '00_COSAS' })).toMatch(/internos/);
  });
  it('sesión de trabajo', async () => {
    await hecho(bloque({ accion: 'proyecto.sesion', proyecto: 'SAO/En Mí', duracion: '2h 30min', descripcion: 'Voces' }));
    expect(t.a.json.get('enmi/tasks.json')).toMatchObject({ workSessions: [{ duration: '2h 30m', description: 'Voces' }] });
  });
});

describe('matrices', () => {
  it('encuentra sola la matriz por la canción, dice lo que había y calcula el progreso', async () => {
    const r = await hecho(bloque({ accion: 'matriz.marcar', canciones: ['en mi'], fases: ['master'], estado: 'hecho' }));
    expect(r.lineas[0]).toBe('Álbum Ezy (SAO): En Mí · Master → hecho (antes pendiente); va al 50 %');
    expect(matriz('sao').productionGrid.rows[0].cells.c2.status).toBe('done');
  });
  it('entre una completada y una activa que se llaman igual, la activa; y lee el formato antiguo', async () => {
    await hecho(bloque({ accion: 'matriz.marcar', matriz: 'Te Dejo Sola', canciones: ['todas'], fases: ['todas'], estado: 'hecho' }));
    expect(matriz('problem', 1).productionGrid.rows[0].cells.k1.status).toBe('done');
  });
  it('la fecha crea su evento, quitarla lo borra y deshacer lo recupera', async () => {
    await hecho(bloque({ accion: 'matriz.marcar', canciones: ['Otro Nivel'], fases: ['Mix'], fecha: '2026-12-30' }));
    expect([...t.a.calendario.values()]).toMatchObject([{ inicio: '2026-12-30' }]);
    const b = bloque({ accion: 'matriz.marcar', canciones: ['Otro Nivel'], fases: ['Mix'], fecha: null });
    await hecho(b);
    expect(t.a.calendario.size).toBe(0);
    await deshacer(b.id, t.e);
    const x = matriz('sao').productionGrid.rows[1].cells.c1 as { dueDate?: string; eventId?: string };
    expect(x.dueDate).toBe('2026-12-30'); expect(t.a.calendario.get(x.eventId!)).toBeTruthy();
  });
  it('quitar una fase borra sus casillas y deshacer las devuelve', async () => {
    const antes = structuredClone(matriz('sao'));
    const b = bloque({ accion: 'matriz.editar', matriz: 'Álbum Ezy', quitar_fases: ['Mix'], añadir_canciones: ['Soy Yo'], estado: 'automatico' });
    await hecho(b);
    expect(matriz('sao').productionGrid.rows[0].cells.c1).toBeUndefined(); expect(matriz('sao').forceStatus).toBeUndefined();
    await deshacer(b.id, t.e);
    const m = matriz('sao');
    expect(m.forceStatus).toBe('active'); expect(m.productionGrid.rows).toEqual(antes.productionGrid.rows);
    expect(m.productionGrid.columns.map(c => c.id).sort()).toEqual(['c1', 'c2', 'c3']);
  });
  it('lista de una casilla, notas y errores claros', async () => {
    await hecho(bloque({ accion: 'matriz.checklist', cancion: 'En Mí', fase: 'Pendiente', añadir: ['Subir voz', 'Quitar clic'] }, { accion: 'matriz.checklist', cancion: 'En Mí', fase: 'Pendiente', hechos: ['quitar clic'] }, { accion: 'matriz.comentar', cancion: 'En Mí', texto: 'Falta el coro' }));
    const c = matriz('sao').productionGrid.rows[0].cells;
    expect(c.c3.checklist!.map(x => x.done)).toEqual([false, true]); expect(c._comments.textValue).toBe('Falta el coro');
    t.a.escrituras = 0;
    expect(await falla({ accion: 'matriz.marcar', canciones: ['En Mí'], fases: ['Mastering'], estado: 'hecho' })).toMatch(/Mix.*Master/);
    expect(await falla({ accion: 'matriz.marcar', canciones: ['En Mí'], fases: ['Mix'] })).toMatch(/estado/);
    expect(await falla({ accion: 'matriz.marcar', canciones: ['Inventada'], fases: ['Mix'], estado: 'hecho' })).toMatch(/ninguna matriz/);
  });
});

describe('portal y beats', () => {
  it('oculta apartados sin perder el resto y responde a un mensaje', async () => {
    await hecho(bloque({ accion: 'portal.editar', artista: 'Problem', ocultar: ['pagos'], herramientas: ['stems'] }, { accion: 'portal.responder', artista: 'Problem', mensaje: 'Hecho', responde_a: 'fb_1' }));
    const c = t.a.json.get('problem/portal_config.json') as PortalConfig;
    expect(c.modules!.find(m => m.type === 'finances')!.isVisible).toBe(false); expect(c.modules!.length).toBeGreaterThan(3); expect(c.allowedTools).toEqual(['stems']);
    const { feedback } = t.a.json.get('problem/portal_feedback.json') as { feedback: { fromProducer?: boolean; replyTo?: string; isRead: boolean }[] };
    expect(feedback).toMatchObject([{ fromProducer: true, replyTo: 'fb_1' }, { isRead: true }]);
  });
  it('enviar el mismo beat dos veces amplía el envío; reservarlo lo quita de los demás', async () => {
    await hecho(bloque({ accion: 'beats.enviar', beats: ['Reggaeton 2026'], artistas: ['SAO'] }));
    const r = await hecho(bloque({ accion: 'beats.enviar', beats: ['Reggaeton 2026'], artistas: ['Problem'] }));
    const db = () => t.a.json.get('personales/beat_library.json') as BeatLibraryDb;
    expect(db().sends).toHaveLength(1); expect(db().sends[0].artistIds).toEqual(['sao', 'problem']); expect(r.lineas[0]).toMatch(/2 beats/);
    const b = bloque({ accion: 'beats.asignar', beats: ['Perreo 98'], artista: 'SAO' });
    await hecho(b);
    expect(db().assignments).toMatchObject([{ fileId: 'beat1', artistName: 'SAO' }]);
    await deshacer(b.id, t.e);
    expect(db().assignments).toEqual([]);
  });
});

describe('archivos', () => {
  it('renombra con su extensión, mueve y pone caducidad en un solo cambio', async () => {
    const b = bloque({ accion: 'archivo.renombrar', archivo: 'SAO/En Mí/En Mí Mix v3', nombre: 'En Mí Mix Final' }, { accion: 'archivo.mover', archivo: 'mix-en-mi-0000000000000', a: 'SAO/Álbum Ezy' }, { accion: 'archivo.caducidad', archivo: 'mix-en-mi-0000000000000', fecha: '2026-12-31' });
    await hecho(b);
    expect(t.a.escrituras).toBe(1);
    expect(t.a.archivos.get('mix-en-mi-0000000000000')).toMatchObject({ nombre: 'En Mí Mix Final.wav', padre: 'album', caduca: Date.parse('2026-12-31T22:59:00Z') });
    await deshacer(b.id, t.e);
    expect(t.a.archivos.get('mix-en-mi-0000000000000')).toMatchObject({ nombre: 'En Mí Mix v3.wav', padre: 'enmi', caduca: null });
  });
  it('nunca toca lo interno, los JSON ni las carpetas de artista o proyecto', async () => {
    expect(await falla({ accion: 'archivo.papelera', archivo: 'secreto-00000000000000' })).toMatch(/no es un archivo del estudio/);
    expect(await falla({ accion: 'carpeta.crear', en: 'interna', nombre: 'x' })).toMatch(/no es del estudio/);
    expect(await falla({ accion: 'archivo.papelera', archivo: 'SAO/En Mí' })).toMatch(/proyecto\.eliminar/);
  });
  it('deshacer no pisa un archivo que Pablo ha cambiado después', async () => {
    const b = bloque({ accion: 'archivo.renombrar', archivo: 'mix-en-mi-0000000000000', nombre: 'Uno' });
    await hecho(b);
    t.a.archivos.get('mix-en-mi-0000000000000')!.nombre = 'De Pablo.wav';
    const r = await deshacer(b.id, t.e);
    expect(r.ok).toBe(false); expect(r.texto).toMatch(/ha cambiado después/);
  });
});

describe('calendario y pagos', () => {
  it('mueve un evento conservando la duración y lo devuelve', async () => {
    await hecho(bloque({ accion: 'evento.crear', titulo: 'Mezcla SAO', fecha: '2026-12-28', hora: '17:00', minutos: 90 }));
    const b = bloque({ accion: 'evento.editar', evento: 'mezcla sao', fecha: '2026-12-29', hora: '23:30' });
    await hecho(b);
    expect([...t.a.calendario.values()]).toMatchObject([{ inicio: '2026-12-29T23:30', fin: '2026-12-30T01:00' }]);
    await deshacer(b.id, t.e);
    expect([...t.a.calendario.values()]).toMatchObject([{ inicio: '2026-12-28T17:00', fin: '2026-12-28T18:30' }]);
  });
  it('los eventos de una matriz se cambian desde la matriz', async () => {
    await hecho(bloque({ accion: 'matriz.marcar', canciones: ['Otro Nivel'], fases: ['Mix'], fecha: '2026-12-30' }));
    t.a.escrituras = 0;
    expect(await falla({ accion: 'evento.eliminar', evento: 'Álbum Ezy' })).toMatch(/matriz\.marcar/);
  });
  it('pagos', async () => {
    await hecho(bloque({ accion: 'pago.crear', artista: 'SAO', importe: '40', concepto: 'Mezcla Sola' }));
    await hecho(bloque({ accion: 'pago.editar', pago: 'Mezcla Sola', estado: 'pagado' }));
    expect(t.a.json.get('raiz/payments_db.json')).toMatchObject([{ amount: 40, status: 'paid', artistId: 'sao' }]);
    t.a.escrituras = 0;
    expect(await falla({ accion: 'pago.crear', artista: 'SAO', importe: 0 })).toMatch(/mayor que cero/);
  });
});

describe('Instagram y vídeos', () => {
  const programar = { accion: 'instagram.programar', video: 'EN MÍ', cuando: '2026-12-27T18:00', texto: 'Así suena' };
  it('un vídeo definitivo se manda al PC con la publicación ya validada; deshacer lo cancela', async () => {
    const b = bloque(programar);
    const r = await hecho(b);
    expect(r.lineas.join('\n')).toMatch(/el PC lo está haciendo/);
    expect([...t.a.trabajos.values()]).toMatchObject([{ tipo: 'instagram', video: expect.stringMatching(/en_mi\.mp4$/), publicacion: { format: 'REEL', status: 'PENDING', scheduledFor: '2026-12-27T17:00:00.000Z' } }]);
    expect((await deshacer(b.id, t.e)).ok).toBe(true);
    expect(t.a.trabajos.size).toBe(0);
  });
  it('no programa en pasado, sin conexión ni un vídeo sin terminar', async () => {
    expect(await falla({ ...programar, cuando: '2026-12-23T11:02' })).toMatch(/menos de 5 minutos/);
    expect(await falla({ ...programar, video: 'NOCHE' })).toMatch(/solo vale para vídeos definitivo/);
    t.a.conectado = false;
    expect(await falla(programar)).toMatch(/no está conectado/);
  });
  it('cancelar y reactivar', async () => {
    t.a.posts.set('p1', { id: 'p1', title: 'EN MÍ', format: 'REEL', media: [{ fileId: 'f', kind: 'video', mimeType: 'video/mp4', name: 'a.mp4', width: 1080, height: 1920, duration: 30, size: 1e6 }], caption: '', collaborators: [], status: 'PENDING', scheduledFor: '2026-12-27T17:00:00.000Z', attempts: 0, createdAt: 'x', updatedAt: 'x', links: {} } as never);
    await hecho(bloque({ accion: 'instagram.cancelar', publicacion: 'en mi' }));
    expect(t.a.posts.get('p1')!.status).toBe('CANCELLED');
    await hecho(bloque({ accion: 'instagram.reactivar', publicacion: 'en mi', cuando: '2026-12-28T18:00' }));
    expect(t.a.posts.get('p1')).toMatchObject({ status: 'PENDING', scheduledFor: '2026-12-28T17:00:00.000Z' });
  });
  it('ficha con nombres aproximados, marca equivocada y versión equivocada', async () => {
    await hecho(bloque({ accion: 'video.ficha', video: 'noche', ficha: { tramo: '0:20 → 0:45' } }));
    expect([...t.a.trabajos.values()]).toMatchObject([{ tipo: 'ficha', ficha: { 'Tramo (de → a)': '0:20 → 0:45' } }]);
    expect(await falla({ accion: 'video.ficha', video: 'noche', ficha: { director: 'yo' } })).toMatch(/Campos: Nombre del vídeo/);
    expect(await falla({ accion: 'video.preparar', nombre: 'X', marca: 'vudu', formato: 'beats' })).toMatch(/no se mezclan/);
    expect(await falla({ accion: 'video.definitivo', video: 'NOCHE', version: 'v1' })).toMatch(/v2/);
    expect(await falla({ accion: 'video.preparar', nombre: '..\\fuera', marca: 'ezy', formato: 'beats' })).toMatch(/no puede llevar/);
  });
  it('con el PC apagado queda en cola; si el PC falla, lo dice', async () => {
    t.a.foto!.latido = 0;
    expect((await hecho(bloque({ accion: 'video.cambios', video: 'NOCHE', cambios: ['Más corto'] }))).lineas.at(-1)).toMatch(/cuando el PC de casa esté encendido/);
    t.a.foto!.latido = t.a.reloj.getTime(); t.a.pc = () => ({ ok: false, texto: 'no encuentro la carpeta' });
    const nota = { accion: 'video.nota', video: 'NOCHE', texto: 'hola' };
    const solo = bloque(nota);
    expect(error(await va(solo))).toMatch(/No se ha hecho.*no encuentro la carpeta/);
    const mixto = await hecho(bloque(nota, { accion: 'evento.crear', titulo: 'x', fecha: '2026-12-30' }));
    expect(mixto.parcial).toBe(true); expect(mixto.avisos[0]).toMatch(/no encuentro la carpeta/);
    t.a.pc = () => ({ ok: true, texto: 'Apuntado' });
    expect((await hecho(solo)).lineas.at(-1)).toBe('PC: Apuntado');
  });
});
