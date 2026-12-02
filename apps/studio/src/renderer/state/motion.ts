import { useEffect, useState } from 'react';
import { motionAllowed, type StudioSettings } from '../../shared/settings.ts';

const QUERY = '(prefers-reduced-motion: reduce)';

export function useSystemReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(QUERY);
    const update = () => setReduced(list.matches);
    list.addEventListener?.('change', update);
    return () => list.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

// Whether state-driven motion may run, and whether the optional ambient float of the phantom may run.
export function useMotion(settings: StudioSettings): { readonly motion: boolean; readonly ambient: boolean } {
  const reduced = useSystemReducedMotion();
  const motion = motionAllowed(settings, reduced);
  return { motion, ambient: motion && settings.ambientAnimation };
}
