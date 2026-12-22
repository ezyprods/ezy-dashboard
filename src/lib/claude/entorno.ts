import { accesoDrive } from './accesoDrive';
import { historialDrive } from './historial';
import type { Entorno } from './motor';

export const entorno = (): Entorno => {
  const secreto = process.env.BETTER_AUTH_SECRET;
  if (!secreto) throw new Error('Falta BETTER_AUTH_SECRET');
  return { acceso: accesoDrive, historial: historialDrive, secreto };
};
