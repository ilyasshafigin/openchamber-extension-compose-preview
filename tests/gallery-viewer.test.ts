import { describe, expect, test } from 'bun:test';
import { viewerNeighbor } from '../blocks/gallery/viewer';

describe('enlarged gallery navigation', () => {
  test('follows loaded group and variant order without wrapping', () => {
    const a = { name: 'A light', loaded: true }, b = { name: 'A dark', loaded: false };
    const c = { name: 'B light', loaded: true }, d = { name: 'B dark', loaded: true };
    const groups = [[a, b], [c, d]], ready = (item: typeof a) => item.loaded;
    expect(viewerNeighbor(groups, a, -1, ready)).toBeNull();
    expect(viewerNeighbor(groups, a, 1, ready)).toBe(c);
    expect(viewerNeighbor(groups, c, -1, ready)).toBe(a);
    expect(viewerNeighbor(groups, c, 1, ready)).toBe(d);
    expect(viewerNeighbor(groups, d, 1, ready)).toBeNull();
  });

  test('includes later loads and ignores unavailable or removed selections', () => {
    const a = { loaded: true }, b = { loaded: false }, c = { loaded: true };
    const groups = [[a, b, c]], ready = (item: typeof a) => item.loaded;
    expect(viewerNeighbor(groups, a, 1, ready)).toBe(c);
    b.loaded = true;
    expect(viewerNeighbor(groups, a, 1, ready)).toBe(b);
    expect(viewerNeighbor(groups, b, 1, ready)).toBe(c);
    b.loaded = false;
    expect(viewerNeighbor(groups, b, 1, ready)).toBeNull();
    expect(viewerNeighbor(groups, { loaded: true }, 1, ready)).toBeNull();
  });
});
