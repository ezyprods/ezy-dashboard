'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canInstallHelper, downloadInstaller, helperBlocked, helperKnown, helperPostponed, helperStatus, postponeHelper, type HelperStatus } from '@/lib/localHelper';

/** none: no está (o no contesta) · installing: falta abrir el instalador · preparing: bajando sus piezas · ready: a trabajar */
export type HelperState = 'none' | 'installing' | 'preparing' | 'ready';

const LOOK_EVERY_MS = 1500;
const GIVE_UP_MS = 30 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** El programa de este ordenador que baja las canciones en segundos: si está, cómo va y cómo ponerlo. */
export function useLocalHelper() {
  const [state, setState] = useState<HelperState>('none');
  const [percent, setPercent] = useState(0);
  /** El navegador tiene denegado el permiso para hablar con el programa. */
  const [blocked, setBlocked] = useState(false);
  const [canInstall, setCanInstall] = useState(false);
  const current = useRef<HelperState>('none');
  const alive = useRef(true);
  const following = useRef(false);
  const firstLook = useRef<Promise<unknown>>(Promise.resolve());

  const isReady = useCallback(() => current.current === 'ready', []);
  const change = useCallback((next: HelperState) => { current.current = next; if (alive.current) setState(next); }, []);

  const look = useCallback(async (): Promise<HelperStatus | null> => {
    const status = await helperStatus();
    if (status) {
      setPercent(status.preparando ?? 100);
      change(status.listo ? 'ready' : 'preparing');
    } else if (current.current === 'ready' || current.current === 'preparing') change('none');
    return status;
  }, [change]);

  /** Mira cada poco hasta que esté listo o se deje para luego. */
  const follow = useCallback(async () => {
    if (following.current) return;
    following.current = true;
    const until = Date.now() + GIVE_UP_MS;
    while (alive.current && Date.now() < until && (current.current === 'installing' || current.current === 'preparing')) {
      const before = current.current;
      await look();
      // Un tropiezo mientras se prepara no es que se haya quitado
      if (before === 'preparing' && !isReady()) setState((now) => { if (now === 'none') current.current = 'installing'; return now === 'none' ? 'installing' : now; });
      setBlocked(await helperBlocked());
      if (!isReady()) await sleep(LOOK_EVERY_MS);
    }
    following.current = false;
  }, [look, isReady]);

  useEffect(() => {
    alive.current = true;
    setCanInstall(canInstallHelper());
    if (helperKnown()) firstLook.current = look().then((s) => { if (s && !s.listo) follow(); });
    return () => { alive.current = false; };
  }, [look, follow]);

  /** Baja el instalador y espera a que lo abran. Dentro de un clic. */
  const install = useCallback(() => {
    downloadInstaller();
    if (current.current === 'none') change('installing');
    follow();
  }, [change, follow]);

  const postpone = useCallback(() => { postponeHelper(); change('none'); }, [change]);

  /** ¿Está listo? Al abrir la página espera a la primera respuesta. */
  const ready = useCallback(async () => { await firstLook.current; return current.current === 'ready'; }, []);

  /** Ha dejado de contestar: se abre solo en unos segundos (al ponerse al día, por ejemplo). */
  const recover = useCallback(async () => {
    for (let i = 0; i < 10 && alive.current; i++) {
      await sleep(2000);
      if ((await look())?.listo) return true;
    }
    return false;
  }, [look]);

  const isOffered = useCallback(() => current.current !== 'none' || helperPostponed(), []);

  return useMemo(() => ({ state, percent, blocked, canInstall, look, install, postpone, ready, recover, isReady, isOffered }),
    [state, percent, blocked, canInstall, look, install, postpone, ready, recover, isReady, isOffered]);
}
