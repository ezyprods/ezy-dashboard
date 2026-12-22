/**
 * Cambios entre dos versiones de un JSON, para poder guardarlos y deshacerlos sin pisar lo que haya
 * cambiado después. Las listas de elementos con `id` (artistas, pagos, matrices, canciones…) se
 * comparan elemento a elemento; el resto de listas, enteras.
 */

export type Paso = string | { id: string };
export interface Cambio {
  ruta: Paso[];
  /** Ausente = no existía */
  antes?: unknown;
  /** Ausente = se quitó */
  despues?: unknown;
  /** Posición del elemento en su lista */
  pos?: number;
}

type Obj = Record<string, unknown>;
const esObjeto = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const conId = (v: unknown): v is (Obj & { id: string })[] =>
  Array.isArray(v) && v.every(x => esObjeto(x) && typeof x.id === 'string') && new Set(v.map(x => (x as Obj).id)).size === v.length;
/** Igualdad por contenido, sin que importe el orden de las claves; undefined = ausente. */
export function iguales(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => iguales(x, b[i]));
  if (!esObjeto(a) || !esObjeto(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => iguales(a[k], b[k]));
}

export function diferencias(antes: unknown, despues: unknown, ruta: Paso[] = []): Cambio[] {
  if (iguales(antes, despues)) return [];
  if (esObjeto(antes) && esObjeto(despues)) {
    return [...new Set([...Object.keys(antes), ...Object.keys(despues)])].flatMap(k => diferencias(antes[k], despues[k], [...ruta, k]));
  }
  if (conId(antes) && conId(despues) && antes.length + despues.length > 0) {
    const out: Cambio[] = [];
    const nuevos = new Map(despues.map(x => [x.id, x]));
    antes.forEach((x, pos) => {
      const paso = [...ruta, { id: x.id }];
      if (nuevos.has(x.id)) out.push(...diferencias(x, nuevos.get(x.id), paso));
      else out.push({ ruta: paso, antes: x, pos });
    });
    const viejos = new Set(antes.map(x => x.id));
    despues.forEach((x, pos) => { if (!viejos.has(x.id)) out.push({ ruta: [...ruta, { id: x.id }], despues: x, pos }); });
    return out;
  }
  const c: Cambio = { ruta };
  if (antes !== undefined && antes !== null) c.antes = antes;
  if (despues !== undefined && despues !== null) c.despues = despues;
  return 'antes' in c || 'despues' in c ? [c] : [];
}

/** Los mismos cambios al revés, en orden inverso. */
export const invertir = (cambios: Cambio[]): Cambio[] => [...cambios].reverse().map(({ ruta, antes, despues, pos }) => ({
  ruta,
  ...(despues !== undefined && { antes: despues }),
  ...(antes !== undefined && { despues: antes }),
  ...(pos !== undefined && { pos }),
}));

export const textoRuta = (ruta: Paso[]) => ruta.map(p => (typeof p === 'string' ? p : '·')).filter(p => p !== '·').join(' › ') || 'contenido';

/**
 * Aplica los cambios a la versión actual del documento. Un cambio cuyo valor de partida ya no es el
 * esperado (alguien lo tocó entre medias) no se aplica y se devuelve en `conflictos`.
 */
export function aplicarCambios(doc: unknown, cambios: Cambio[]): { doc: unknown; conflictos: Cambio[] } {
  const raiz = { v: structuredClone(doc ?? undefined) };
  const conflictos: Cambio[] = [];
  for (const c of cambios) {
    let padre: Obj | unknown[] = raiz as Obj;
    let paso: Paso = 'v';
    let roto = false;
    for (const sig of c.ruta) {
      const hijo: unknown = typeof paso === 'string' ? (padre as Obj)[paso] : (padre as Obj[]).find(x => x?.id === (paso as { id: string }).id);
      if (typeof sig === 'string' ? !esObjeto(hijo) : !Array.isArray(hijo)) {
        // Si la rama no existe todavía, se crea solo para añadir algo dentro
        if (hijo !== undefined || 'antes' in c || typeof paso !== 'string') { roto = true; break; }
        (padre as Obj)[paso] = typeof sig === 'string' ? {} : [];
        padre = (padre as Obj)[paso] as Obj;
      } else padre = hijo as Obj | unknown[];
      paso = sig;
    }
    if (roto) { conflictos.push(c); continue; }
    if (typeof paso === 'string') {
      const actual = (padre as Obj)[paso] ?? undefined;
      if (iguales(actual, c.despues)) continue;
      if (!iguales(actual, c.antes)) { conflictos.push(c); continue; }
      if (c.despues === undefined) delete (padre as Obj)[paso]; else (padre as Obj)[paso] = structuredClone(c.despues);
    } else {
      const lista = padre as Obj[];
      const i = lista.findIndex(x => x?.id === (paso as { id: string }).id);
      const actual = i === -1 ? undefined : lista[i];
      if (iguales(actual, c.despues)) continue;
      if (!iguales(actual, c.antes)) { conflictos.push(c); continue; }
      if (c.despues === undefined) lista.splice(i, 1);
      else if (i === -1) lista.splice(Math.min(c.pos ?? lista.length, lista.length), 0, structuredClone(c.despues) as Obj);
      else lista[i] = structuredClone(c.despues) as Obj;
    }
  }
  return { doc: raiz.v ?? null, conflictos };
}
