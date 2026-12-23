import type { GallerySaveEvent } from '../../shared/gallery';

export type SaveOutcome = GallerySaveEvent['result'] | 'unknown' | 'detached';

/** Subscribes before the final upload so an early terminal event is retained. */
export function createSaveWaiter(id: string, timeoutMs: number) {
  let resolve!: (outcome: SaveOutcome) => void;
  let settled = false;
  const result = new Promise<SaveOutcome>(done => { resolve = done; });
  const timer = setTimeout(() => finish('unknown'), timeoutMs);
  function finish(outcome: SaveOutcome) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve(outcome);
  }
  return {
    result,
    accept(data: unknown) {
      if (!data || typeof data !== 'object' || !('id' in data) || !('result' in data) || data.id !== id) return;
      if (data.result === 'saved' || data.result === 'cancelled' || data.result === 'failed') finish(data.result);
    },
    detach() { finish('detached'); },
  };
}
