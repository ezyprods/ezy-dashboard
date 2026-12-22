import { randomUUID } from 'node:crypto';
import type { Payment } from '@/types';
import type { Evento } from '../acceso';
import { ESTADOS_PAGO, fechaES, isoAMadrid, madridAIso, METODOS_PAGO, norm } from '../lenguaje';
import { CARPETA_MIME, elegir, falla, type Pasada } from '../pasada';
import { poner, txt, type Hacer } from './tipos';

// ── Archivos ─────────────────────────────────────────────────────────────────
/** Un archivo o carpeta suelta: los artistas y proyectos tienen sus propias acciones. */
async function suelto(p: Pasada, ref: unknown, accion: string) {
  const a = await p.archivo(ref);
  if (a.mime === CARPETA_MIME) {
    const f = p.carpetas.get(a.id);
    if (f?.parent === p.acceso.raiz) falla(`«${a.nombre}» es la carpeta de un artista: usa artista.${accion}`);
    if (f?.parent && p.artistas().some(x => x.id === f.parent) && p.proyectosDe(f.parent).some(x => x.id === f.id)) falla(`«${a.nombre}» es un proyecto: usa proyecto.${accion}`);
  }
  return a;
}
const donde = (p: Pasada, padre?: string) => p.rutaDe(padre) || 'el estudio';

const renombrar: Hacer = async (p, a) => {
  const f = await suelto(p, a.archivo, 'editar');
  const ext = /\.[a-z0-9]{2,5}$/i.exec(f.nombre)?.[0] ?? '';
  let nombre = txt(a.nombre)!;
  // «Mix final» para un WAV sigue siendo un WAV
  if (f.mime !== CARPETA_MIME && ext && !nombre.toLowerCase().endsWith(ext.toLowerCase())) nombre += ext;
  if (/\.json$/i.test(nombre)) falla('los .json son datos internos de la plataforma');
  p.cambiarArchivo(f, { nombre });
  return `«${f.nombre}» → «${nombre}» (${donde(p, f.padre)})`;
};
const mover: Hacer = async (p, a) => {
  const f = await suelto(p, a.archivo, 'editar');
  const destino = p.carpeta(a.a);
  if (destino.id === f.padre) falla(`«${f.nombre}» ya está ahí`);
  for (let c: string | undefined = destino.id, i = 0; c && i < 40; c = p.carpetas.get(c)?.parent, i++) if (c === f.id) falla('una carpeta no se puede meter dentro de sí misma');
  const desde = donde(p, f.padre);
  p.cambiarArchivo(f, { padre: destino.id });
  return `«${f.nombre}»: de ${desde} a ${p.rutaDe(destino.id)}`;
};
const caducidad: Hacer = async (p, a) => {
  const f = await suelto(p, a.archivo, 'editar');
  if (f.mime === CARPETA_MIME) falla('solo caducan los archivos, no las carpetas');
  if (a.fecha === null) { p.cambiarArchivo(f, { caduca: null }); return `«${f.nombre}» ya no caduca`; }
  const fin = Date.parse(madridAIso(`${a.fecha}T23:59`));
  if (fin < p.acceso.ahora().getTime()) falla('esa fecha ya ha pasado');
  p.cambiarArchivo(f, { caduca: fin });
  return `«${f.nombre}» irá a la papelera al acabar el ${fechaES(txt(a.fecha)!)}`;
};
const papelera: Hacer = async (p, a) => {
  const f = await suelto(p, a.archivo, 'eliminar');
  p.cambiarArchivo(f, { papelera: true });
  return `ELIMINAR ${f.mime === CARPETA_MIME ? 'la carpeta' : 'el archivo'} «${f.nombre}» (${donde(p, f.padre)}) → papelera`;
};
const crearCarpeta: Hacer = async (p, a) => {
  const madre = p.carpeta(a.en);
  const nombre = txt(a.nombre)!;
  if ([...p.carpetas.values()].some(f => f.parent === madre.id && norm(f.name) === norm(nombre))) falla(`ya hay una carpeta «${nombre}» ahí`);
  p.nuevaCarpeta(nombre, madre.id);
  return `Carpeta nueva: ${p.rutaDe(madre.id)}/${nombre}`;
};

// ── Calendario del estudio ───────────────────────────────────────────────────
const sumar = (local: string, minutos: number) => new Date(Date.parse(`${local}:00Z`) + minutos * 60_000).toISOString().slice(0, 16);
const cuando = (e: { inicio: string; fin: string }) => `${fechaES(e.inicio)}${e.inicio.length === 10 ? (e.fin !== e.inicio ? ` a ${fechaES(e.fin)}` : ' (todo el día)') : `–${e.fin.slice(11)}`}`;

async function evento(p: Pasada, ref: unknown): Promise<Evento> {
  const texto = String(ref);
  const directo = /^[a-z0-9_]{10,}$/i.test(texto) ? await p.acceso.evento(texto) : null;
  const ahora = p.acceso.ahora().getTime();
  const e = directo ?? elegir('evento', texto, await p.acceso.eventos(new Date(ahora - 7 * 86_400_000).toISOString(), new Date(ahora + 365 * 86_400_000).toISOString(), texto), x => x.titulo, x => x.id, x => `${x.titulo} ${fechaES(x.inicio)}`);
  if (/^Fase: /.test(e.descripcion ?? '')) falla(`«${e.titulo}» es una fecha de una matriz: cámbiala con matriz.marcar («fecha»), y el calendario la sigue`);
  return e;
}
const crearEvento: Hacer = async (p, a) => {
  const fecha = txt(a.fecha)!;
  if (a.hasta && (a.hora || txt(a.hasta)! < fecha)) falla('«hasta» es para eventos de varios días enteros, y tiene que ser posterior a «fecha»');
  const minutos = Number(a.minutos ?? 60);
  if (minutos < 1 || minutos > 1440 * 7) falla('«minutos» no es una duración razonable');
  const inicio = a.hora ? `${fecha}T${a.hora}` : fecha;
  const e = { titulo: txt(a.titulo)!, descripcion: txt(a.descripcion), inicio, fin: a.hora ? sumar(inicio, minutos) : txt(a.hasta) ?? fecha };
  p.efectos.push({ t: 'evento', antes: null, despues: e });
  if (fecha < isoAMadrid(p.iso).slice(0, 10)) p.aviso(`«${e.titulo}» queda en una fecha pasada.`);
  return `Calendario del estudio: «${e.titulo}», ${cuando(e)}`;
};
const editarEvento: Hacer = async (p, a) => {
  const antes = await evento(p, a.evento);
  const e: Omit<Evento, 'id'> = { titulo: txt(a.titulo) ?? antes.titulo, descripcion: a.descripcion === null ? undefined : txt(a.descripcion) ?? antes.descripcion, inicio: antes.inicio, fin: antes.fin };
  if (a.fecha || a.hora || a.minutos) {
    const conHora = antes.inicio.length > 10;
    const duracion = conHora ? (Date.parse(`${antes.fin}:00Z`) - Date.parse(`${antes.inicio}:00Z`)) / 60_000 : 60;
    const dia = txt(a.fecha) ?? antes.inicio.slice(0, 10);
    const hora = txt(a.hora) ?? (conHora ? antes.inicio.slice(11) : undefined);
    if (!hora && a.minutos) falla('ese evento es de todo el día: di también la «hora»');
    e.inicio = hora ? `${dia}T${hora}` : dia;
    e.fin = hora ? sumar(e.inicio, Number(a.minutos ?? duracion)) : new Date(Date.parse(`${dia}T00:00:00Z`) + Date.parse(`${antes.fin}T00:00:00Z`) - Date.parse(`${antes.inicio}T00:00:00Z`)).toISOString().slice(0, 10);
  }
  p.efectos.push({ t: 'evento', antes, despues: e });
  return `Evento «${antes.titulo}» (${cuando(antes)}) → «${e.titulo}», ${cuando(e)}`;
};
const eliminarEvento: Hacer = async (p, a) => {
  const antes = await evento(p, a.evento);
  p.efectos.push({ t: 'evento', antes, despues: null });
  return `ELIMINAR del calendario «${antes.titulo}», ${cuando(antes)}`;
};

// ── Pagos de la plataforma ───────────────────────────────────────────────────
const pagos = (p: Pasada) => p.doc<Payment[]>(p.acceso.raiz, 'payments_db.json', []);
const euros = (n: number) => `${n.toLocaleString('es-ES', { minimumFractionDigits: n % 1 ? 2 : 0 })} €`;
function datosPago(x: Payment, a: Record<string, unknown>) {
  poner(x, 'amount', a.importe);
  poner(x, 'concept', a.concepto);
  poner(x, 'date', a.fecha);
  poner(x, 'status', a.estado && ESTADOS_PAGO[a.estado as keyof typeof ESTADOS_PAGO]);
  poner(x, 'method', a.metodo && METODOS_PAGO[a.metodo as keyof typeof METODOS_PAGO]);
  if (!(x.amount > 0)) falla('el importe tiene que ser mayor que cero');
}
const crearPago: Hacer = async (p, a) => {
  const artista = p.artista(a.artista);
  const x: Payment = { id: randomUUID(), artistId: artista.id, amount: 0, date: isoAMadrid(p.iso).slice(0, 10), status: 'pending', method: 'bizum', createdAt: p.iso, updatedAt: p.iso };
  if (a.proyecto) x.projectId = p.proyecto(a.proyecto, artista.id).proyecto.id;
  datosPago(x, a);
  (await pagos(p)).push(x);
  return `Pago de ${artista.name}: ${euros(x.amount)}${x.concept ? ` (${x.concept})` : ''}, ${a.estado ?? 'pendiente'}`;
};
const pago = async (p: Pasada, a: Record<string, unknown>) => {
  const todos = await pagos(p);
  const x = elegir('pago', txt(a.pago)!, todos, y => y.concept ?? '', y => y.id, y => `${p.carpetas.get(y.artistId)?.name ?? '¿?'} ${euros(y.amount)} ${y.concept ?? ''}`);
  return { todos, x, de: p.carpetas.get(x.artistId)?.name ?? '¿?' };
};
const editarPago: Hacer = async (p, a) => {
  const { x, de } = await pago(p, a);
  datosPago(x, a);
  x.updatedAt = p.iso;
  return `Pago de ${de}: ${euros(x.amount)}${x.concept ? ` (${x.concept})` : ''}, ${Object.entries(ESTADOS_PAGO).find(([, v]) => v === x.status)?.[0]}`;
};
const eliminarPago: Hacer = async (p, a) => {
  const { todos, x, de } = await pago(p, a);
  todos.splice(todos.indexOf(x), 1);
  return `ELIMINAR el pago de ${de}: ${euros(x.amount)}${x.concept ? ` (${x.concept})` : ''}`;
};

export const archivos: Record<string, Hacer> = {
  'archivo.renombrar': renombrar, 'archivo.mover': mover, 'archivo.caducidad': caducidad, 'archivo.papelera': papelera, 'carpeta.crear': crearCarpeta,
  'evento.crear': crearEvento, 'evento.editar': editarEvento, 'evento.eliminar': eliminarEvento,
  'pago.crear': crearPago, 'pago.editar': editarPago, 'pago.eliminar': eliminarPago,
};
