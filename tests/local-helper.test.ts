import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INSTALLER_NAME } from '@/lib/localHelper';
import { readSteps } from '@/lib/songDownload';

const installer = fs.readFileSync(`public/descargas/${INSTALLER_NAME}`, 'latin1');
const helper = fs.readFileSync('public/descargas/ayudante.mjs', 'utf8');

describe('EZY Descargas', () => {
  it('el instalador se publica como lo necesita Windows: solo ASCII y saltos CRLF', () => {
    expect(installer).toMatch(/^[\x00-\x7f]*$/);
    expect(installer.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('el instalador abre el Node que ha bajado, no otro que haya en el ordenador', () => {
    expect(installer).toContain('"%DIR%\\node.exe" ayudante.mjs --instalar');
    expect(installer).not.toMatch(/^node(\.exe)? /m);
  });

  it('el programa se puede abrir y entiende a la web', () => {
    execFileSync(process.execPath, ['--check', 'public/descargas/ayudante.mjs']);
    const api = (text: string) => text.match(/const API = (\d+);/)?.[1];
    expect(api(helper)).toBe(api(fs.readFileSync('src/lib/localHelper.ts', 'utf8')));
  });

  it('no lleva dentro ninguna clave ni dirección de Drive', () => {
    for (const text of [installer, helper]) expect(text).not.toMatch(/GOOGLE_|refresh_token|client_secret|googleapis/i);
  });

  it('lee una respuesta por líneas aunque llegue cortada', async () => {
    const parts = ['{"tipo":"progreso","progreso":5}\n{"tipo":"li', 'sto","segundos":3}\n'];
    const body = new ReadableStream<Uint8Array>({ start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); } });
    const steps = [];
    for await (const step of readSteps(body)) steps.push(step.tipo);
    expect(steps).toEqual(['progreso', 'listo']);
  });
});
