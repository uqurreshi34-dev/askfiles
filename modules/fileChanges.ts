/**
 * "Files changed" signal. Every change the app makes to files is written to
 * the Activity log, so the log raises this signal and anything holding a
 * saved picture of the files (the Cleaner's scan) knows it is out of date.
 * No imports, so nothing can loop back into it.
 */
type Listener = (source?: string) => void;

const listeners = new Set<Listener>();

export function onFilesChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function markFilesChanged(source?: string): void {
  listeners.forEach(l => {
    try { l(source); } catch {}
  });
}
