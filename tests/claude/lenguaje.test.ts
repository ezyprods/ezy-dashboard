import { describe, expect, it } from 'vitest';
import { CATALOGO, fechaES, GRUPOS, guiaLenguaje, isoAMadrid, leerBloque, madridAIso } from '@/lib/claude/lenguaje';
import { aplicarCambios, diferencias, invertir } from '@/lib/claude/diferencias';
import { ACCIONES } from '@/lib/claude/motor';

const uno = (accion: object) => leerBloque({ ezy: 1, id: 'prueba-a', acciones: [accion] });
const error = (r: ReturnType<typeof leerBloque>) => ('error' in r ? r.error : '');
const accion = (r: ReturnType<typeof leerBloque>) => ('bloque' in r ? r.bloque.acciones[0] : (() => { throw new Error(r.error); })());

describe('catálogo', () => {
  it('cada acción tiene su manejador, su grupo y sale en la guía', () => {
    expect(Object.keys(ACCIONES).sort()).toEqual(Object.keys(CATALOGO).sort());
    const prefijos = Object.values(GRUPOS).flat();
    for (const k of Object.keys(CATALOGO)) { expect(prefijos).toContain(k.split('.')[0]); expect(guiaLenguaje()).toContain(`\n${k}`); }
  });
});

describe('leerBloque', () => {
  it('lo encuentra dentro de una respuesta con vallas y comillas tipográficas', () => {
    const r = leerBloque('Aquí va {esto no}:\n```json\n{ “ezy”: 1, “id”: “uno-a”, “acciones”: [{ “accion”: “artista.crear”, “nombre”: “Ana” }] }\n```\nListo.');
    expect(accion(r)).toEqual({ accion: 'artista.crear', nombre: 'Ana' });
  });
  it('conserva las comillas tipográficas del contenido si el JSON ya era válido', () => {
    expect(accion(leerBloque('{"ezy":1,"id":"uno-a","acciones":[{"accion":"portal.responder","artista":"SAO","mensaje":"he dicho “hola”"}]}')).mensaje).toBe('he dicho “hola”');
  });
  it('rechaza bloques de Vudú, sin id, vacíos y JSON roto', () => {
    expect(error(leerBloque({ vudu: 1, id: 'x-uno', acciones: [] }))).toMatch(/Vudú/);
    expect(error(leerBloque({ ezy: 1, acciones: [{}] }))).toMatch(/id/);
    expect(error(leerBloque({ ezy: 1, id: 'uno-a', acciones: [] }))).toMatch(/acciones/);
    expect(error(leerBloque('{ "ezy": 1, "id": }'))).toMatch(/JSON válido/);
    expect(error(leerBloque('hola'))).toMatch(/ningún bloque/);
  });
  it('entiende tildes, fechas españolas, importes y listas sueltas', () => {
    expect(accion(uno({ accion: 'pago.crear', artista: 'SAO', importe: '1.250,50 €', fecha: '3/1/2027' }))).toMatchObject({ importe: 1250.5, fecha: '2027-01-03' });
    expect(accion(uno({ accion: 'matriz.marcar', canciones: 'En Mí', fases: 'Mix', estado: 'En progreso' }))).toMatchObject({ canciones: ['En Mí'], estado: 'en_progreso' });
    expect(accion(uno({ accion: 'proyecto.editar', proyecto: 'X', anadir_nota: 'ok' }))).toMatchObject({ añadir_nota: 'ok' });
  });
  it('avisa de campos inventados, obligatorios que faltan y días que no cuadran, con la chuleta', () => {
    const e = error(uno({ accion: 'evento.crear', color: 'rojo' }));
    expect(e).toMatch(/color/); expect(e).toMatch(/falta «titulo»/); expect(e).toMatch(/Campos:/);
    expect(error(uno({ accion: 'evento.crear', titulo: 'x', fecha: '2026-12-23', dia: 'lunes' }))).toMatch(/no es lunes/);
    expect('bloque' in uno({ accion: 'evento.crear', titulo: 'x', fecha: '2026-12-23', dia: 'miércoles' })).toBe(true);
    expect(error(uno({ accion: 'evento.crear', titulo: 'x', fecha: '2026-02-30' }))).toMatch(/no es una fecha/);
    expect(error(uno({ accion: 'evento.explotar' }))).toMatch(/evento\.crear/);
  });
});

describe('horas de Madrid', () => {
  it('va y vuelve en invierno, verano y cambio de hora', () => {
    expect(madridAIso('2026-12-23T18:00')).toBe('2026-12-23T17:00:00.000Z');
    expect(madridAIso('2026-07-01T18:00')).toBe('2026-07-01T16:00:00.000Z');
    for (const h of ['2027-03-28T04:00', '2026-10-25T12:00', '2027-01-01T00:00']) expect(isoAMadrid(madridAIso(h))).toBe(h);
    expect(fechaES('2026-12-23')).toBe('mié 23/12/2026');
  });
});

describe('diferencias', () => {
  const antes = { a: 1, lista: [{ id: 'x', v: 1 }, { id: 'y', v: 2 }], nada: 'z' };
  const despues = { a: 2, lista: [{ id: 'y', v: 3 }, { id: 'n', v: 9 }], nueva: true };
  it('aplicar e invertir devuelven lo mismo', () => {
    const c = diferencias(antes, despues);
    const ida = aplicarCambios(antes, c), vuelta = aplicarCambios(despues, invertir(c));
    expect(ida.conflictos).toEqual([]); expect(ida.doc).toEqual(despues);
    expect(vuelta.conflictos).toEqual([]);
    const orden = (d: unknown) => ({ ...(d as typeof antes), lista: [...(d as typeof antes).lista].sort((p, q) => p.id.localeCompare(q.id)) });
    expect(orden(vuelta.doc)).toEqual(antes);
  });
  it('no pisa lo que ha cambiado otra persona después', () => {
    const c = diferencias(antes, despues);
    const { doc, conflictos } = aplicarCambios({ ...despues, a: 77 }, invertir(c));
    expect((doc as typeof antes).a).toBe(77); expect((doc as typeof antes).nada).toBe('z');
    expect(conflictos).toHaveLength(1);
  });
});

describe('instrucciones para el proyecto de Claude', () => {
  it('solo nombran herramientas y acciones que existen', async () => {
    const { INSTRUCCIONES_PROYECTO } = await import('@/lib/claude/instrucciones');
    const { readFileSync } = await import('node:fs');
    const mcp = readFileSync('src/lib/claude/mcp.ts', 'utf8');
    for (const h of INSTRUCCIONES_PROYECTO.match(/ezy_\w+/g)!) expect(mcp).toContain(`'${h}'`);
    for (const a of INSTRUCCIONES_PROYECTO.match(/video\.\w+/g)!) expect(CATALOGO[a]).toBeTruthy();
  });
});
