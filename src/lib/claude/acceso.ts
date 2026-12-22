import type { FolderInfo } from '@/lib/studioIndex';
import type { LibraryNode } from '@/lib/beatLibrary';
import type { IgPost } from '@/types/instagram';
import type { FotoEstudio, Trabajo } from './estudio';

/**
 * Todo lo que el motor necesita del mundo exterior. El motor solo habla con esta interfaz: en
 * producción es Google Drive y Calendar (accesoDrive.ts) y en las pruebas, un estudio de mentira.
 */

export interface Archivo {
  id: string;
  nombre: string;
  mime: string;
  padre?: string;
  modificado?: string;
  bytes?: number;
  /** Fecha (ms) en la que va solo a la papelera */
  caduca?: number | null;
  papelera?: boolean;
  enlace?: string;
  ancho?: number;
  alto?: number;
  segundos?: number;
  bpm?: string;
  tono?: string;
}
export interface CambioArchivo { nombre?: string; padre?: string; caduca?: number | null; papelera?: boolean }

export interface Evento {
  id: string;
  titulo: string;
  descripcion?: string;
  /** «AAAA-MM-DD» (todo el día) o «AAAA-MM-DDTHH:MM» de Madrid */
  inicio: string;
  /** Igual que inicio. En los de todo el día es el último día, incluido */
  fin: string;
}

export interface Acceso {
  ahora(): Date;
  raiz: string;
  carpetas(): Promise<Map<string, FolderInfo>>;
  /** Lectura siempre fresca. `id` null = el archivo no existe */
  leerJson(carpeta: string, nombre: string): Promise<{ id: string | null; datos: unknown }>;
  /** Carpetas que tienen un JSON con ese nombre */
  carpetasCon(nombre: string): Promise<string[]>;
  guardarJson(carpeta: string, nombre: string, id: string | null, datos: unknown): Promise<string>;
  crearCarpeta(nombre: string, padre: string): Promise<string>;
  archivo(id: string): Promise<Archivo | null>;
  buscarArchivos(texto: string): Promise<Archivo[]>;
  contenido(carpeta: string): Promise<Archivo[]>;
  cambiarArchivo(id: string, cambio: CambioArchivo, padreActual?: string): Promise<void>;
  biblioteca(): Promise<{ raiz: string; indice: Map<string, LibraryNode> }>;
  /** Refleja en Google Calendar las fechas de una matriz (apunta los eventId en `nueva`) */
  sincronizarMatriz(titulo: string, nueva: unknown, vieja: unknown, tituloViejo?: string): Promise<void>;
  evento(id: string): Promise<Evento | null>;
  eventos(desde: string, hasta: string, texto?: string): Promise<Evento[]>;
  guardarEvento(e: Omit<Evento, 'id'> & { id?: string }): Promise<string>;
  borrarEvento(id: string): Promise<void>;
  instagramConectado(): Promise<boolean>;
  publicaciones(): Promise<IgPost[]>;
  publicacion(id: string): Promise<IgPost | null>;
  guardarPublicacion(p: IgPost): Promise<void>;
  borrarPublicacion(id: string): Promise<void>;
  estudio(): Promise<FotoEstudio | null>;
  encolar(t: Trabajo): Promise<void>;
  /** Espera la respuesta del PC. null = todavía no ha contestado */
  respuesta(id: string, esperaMs: number): Promise<{ ok: boolean; texto: string } | null>;
  /** true si el PC aún no lo había empezado y ya no lo hará */
  cancelarTrabajo(id: string): Promise<boolean>;
}
