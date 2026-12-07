import { useEffect, useState } from 'react';

export interface ToastEntry {
    id:           string;
    message:      string;
    /** Visual intent — neutral (default) / error / success / warning. Adds a left
     *  accent bar in the DS color; the base card styling stays the same.
     *  `warning` (amber `ih-watch` tokens) is for partial / degraded outcomes
     *  that are NOT outright failures — e.g. "saved, but one side-effect failed". */
    variant?:     'neutral' | 'error' | 'success' | 'warning';
    actionLabel?: string;
    onAction?:    () => void;
    durationMs:   number;
}

type ToastEvent =
  | { type: 'add'; toast: ToastEntry }
  | { type: 'dismiss'; id: string };

let toastListeners: Array<(e: ToastEvent) => void> = [];

/**
 * Toasts pushed before any portal has subscribed — e.g. a landing page's
 * effect on a cold load, which runs before the portal's own subscription
 * effect (the portal renders after the outlet). Without this they would be
 * lost: `pushToast` would fan out to zero listeners. The first portal to
 * mount drains the backlog.
 */
let pendingToasts: ToastEntry[] = [];

/** Shows a toast. Returns its id, so the caller can dismiss it early. */
export function pushToast(t: Omit<ToastEntry, 'id'>): string {
    const full: ToastEntry = { ...t, id: crypto.randomUUID() };
    if (toastListeners.length === 0) pendingToasts.push(full);
    toastListeners.forEach(fn => fn({ type: 'add', toast: full }));
    return full.id;
}

/**
 * Removes a toast before its duration runs out — e.g. its action was taken,
 * so the notice would otherwise keep stating something that is no longer
 * true ("Section deleted" after Undo put it back).
 */
export function dismissToast(id: string) {
    pendingToasts = pendingToasts.filter(p => p.id !== id);
    toastListeners.forEach(fn => fn({ type: 'dismiss', id }));
}

export function useToastQueue(): ToastEntry[] {
    const [queue, setQueue] = useState<ToastEntry[]>([]);

    useEffect(() => {
        const fn = (e: ToastEvent) => {
            if (e.type === 'add') {
                const t = e.toast;
                setQueue(prev => [...prev, t]);
                setTimeout(() => {
                    setQueue(prev => prev.filter(p => p.id !== t.id));
                }, t.durationMs);
            } else {
                setQueue(prev => prev.filter(p => p.id !== e.id));
            }
        };
        toastListeners.push(fn);
        // Toasts pushed before this portal subscribed (a landing page's
        // effect on a cold load) were held in the backlog — drain them now.
        const backlog = pendingToasts;
        pendingToasts = [];
        backlog.forEach(t => fn({ type: 'add', toast: t }));
        return () => { toastListeners = toastListeners.filter(l => l !== fn); };
    }, []);

    return queue;
}
