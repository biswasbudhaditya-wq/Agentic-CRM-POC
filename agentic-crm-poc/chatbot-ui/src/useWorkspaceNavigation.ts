import { useEffect, useRef, useState } from 'react';
import { readWorkspaceRoute } from './customerRoutes';

const location = () => window.location.pathname + window.location.search;
const indexOf = (state: unknown): number | null => typeof state === 'object' && state !== null &&
  'crmWorkspaceIndex' in state && Number.isSafeInteger(state.crmWorkspaceIndex) ? Number(state.crmWorkspaceIndex) : null;

/** Same-document history guard. Route intent is never used as record authorization. */
export function useWorkspaceNavigation(ask: (proceed: () => void) => void, guarded: boolean) {
  const [url, setUrl] = useState(location);
  const current = useRef({ url: location(), index: indexOf(window.history.state) ?? 0 });
  const askRef = useRef(ask); askRef.current = ask;
  const guardedRef = useRef(guarded); guardedRef.current = guarded;
  const restoring = useRef<{ url: string; index: number } | null>(null);
  const permittedPop = useRef(false);

  function commit(path: string, replace: boolean) {
    const index = current.current.index + (replace ? 0 : 1);
    window.history[replace ? 'replaceState' : 'pushState']({ crmWorkspaceIndex: index }, '', path);
    current.current = { url: location(), index }; setUrl(location());
  }
  function navigate(path: string, options: { replace?: boolean; verified?: boolean } = {}) {
    if (path === current.current.url) return;
    const action = () => commit(path, !!options.replace);
    if (options.verified) action(); else askRef.current(action);
  }
  useEffect(() => {
    window.history.replaceState({ ...window.history.state, crmWorkspaceIndex: current.current.index }, '', current.current.url);
    const pop = () => {
      const target = { url: location(), index: indexOf(window.history.state) };
      if (restoring.current) {
        const intent = restoring.current; restoring.current = null;
        askRef.current(() => { permittedPop.current = true; window.history.go(intent.index - current.current.index); });
        return;
      }
      if (guardedRef.current && !permittedPop.current) {
        if (target.index !== null && target.index !== current.current.index) {
          restoring.current = { url: target.url, index: target.index };
          window.history.go(current.current.index - target.index);
        } else {
          window.history.replaceState({ crmWorkspaceIndex: current.current.index }, '', current.current.url);
          askRef.current(() => commit(target.url, true));
        }
        return;
      }
      permittedPop.current = false;
      current.current = { url: target.url, index: target.index ?? current.current.index };
      setUrl(target.url);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const parsed = new URL(url, window.location.origin);
  return { route: readWorkspaceRoute(parsed.pathname, parsed.search), url, navigate };
}
