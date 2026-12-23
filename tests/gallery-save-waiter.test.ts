import { describe, expect, test } from 'bun:test';
import { createSaveWaiter } from '../blocks/gallery/save-waiter';

describe('gallery save confirmation', () => {
  test('retains an early terminal event and ignores unrelated or invalid events', async () => {
    const waiter = createSaveWaiter('our-id', 1000);
    waiter.accept({ id: 'another-id', result: 'saved' });
    waiter.accept({ id: 'our-id', result: 'unexpected' });
    waiter.accept({ id: 'our-id', result: 'saved' });
    waiter.accept({ id: 'our-id', result: 'failed' });
    expect(await waiter.result).toBe('saved');
  });

  test('reports unknown outcome on timeout', async () => {
    const waiter = createSaveWaiter('our-id', 5);
    expect(await waiter.result).toBe('unknown');
  });

  test('detaches without accepting later events', async () => {
    const waiter = createSaveWaiter('our-id', 1000);
    waiter.detach();
    waiter.accept({ id: 'our-id', result: 'saved' });
    expect(await waiter.result).toBe('detached');
  });

  test('retains cancellation and sanitized failure results', async () => {
    for (const outcome of ['cancelled', 'failed'] as const) {
      const waiter = createSaveWaiter('our-id', 1000);
      waiter.accept({ id: 'our-id', result: outcome });
      expect(await waiter.result).toBe(outcome);
    }
  });
});
