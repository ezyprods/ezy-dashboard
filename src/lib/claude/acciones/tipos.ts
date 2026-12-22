import type { AccionPedida } from '../lenguaje';
import type { Pasada } from '../pasada';

/** Ensaya una acción sobre la pasada y devuelve la línea que lo cuenta. Si no puede ser, lanza ErrorAccion. */
export type Hacer = (p: Pasada, a: AccionPedida) => Promise<string>;

export const txt = (v: unknown) => v as string | undefined;
export const lista = (v: unknown) => (v ?? []) as string[];
/** Valor nuevo de un campo: ausente = no se toca; null = se vacía. */
export const poner = <T extends object>(destino: T, clave: keyof T, valor: unknown) => {
  if (valor === undefined) return false;
  if (valor === null) delete destino[clave]; else destino[clave] = valor as T[keyof T];
  return true;
};
/** Texto corto para las líneas de resultado */
export const corto = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
export const enumerar = (xs: string[], max = 6) => (xs.length > max ? `${xs.slice(0, max).join(', ')} y ${xs.length - max} más` : xs.join(', '));
export const idCorto = () => Math.random().toString(36).substring(2, 11);
