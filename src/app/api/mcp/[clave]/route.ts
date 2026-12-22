import { claveValida } from '@/lib/claude/conexion';
import { atenderMcp } from '@/lib/claude/mcp';

/**
 * Conector «EZY» de Claude. La llave va en la dirección (se crea en la página Claude de la
 * plataforma); sin ella responde 404, como si no hubiera nada.
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const nada = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request, { params }: { params: Promise<{ clave: string }> }) {
  if (!(await claveValida((await params).clave))) return nada();
  return atenderMcp(request);
}

// Sin sesiones no hay canal que abrir ni cerrar
export async function GET(_request: Request, { params }: { params: Promise<{ clave: string }> }) {
  if (!(await claveValida((await params).clave))) return nada();
  return new Response(null, { status: 405, headers: { Allow: 'POST' } });
}
