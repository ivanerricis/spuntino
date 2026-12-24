import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { useQueuedPhotos } from './use-queued-photos';

const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
const list = (...names: string[]) => names.map(file) as unknown as FileList;
const revoke = vi.fn();

beforeAll(() => {
  initI18n('it');
});
beforeEach(() => {
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++n}`);
  URL.revokeObjectURL = revoke;
});
afterEach(() => void revoke.mockReset());

const revoked = () => revoke.mock.calls.map(([url]) => url as string);

it('releases a preview only when its photo goes away', () => {
  const { result, unmount } = renderHook(() => useQueuedPhotos(5, 'apiErrors.photos_limit'));
  act(() => result.current.add(list('a.jpg', 'b.jpg')));
  act(() => result.current.add(list('c.jpg')));
  expect(revoked()).toEqual([]);
  act(() => result.current.remove(result.current.queued[1]!));
  expect(revoked()).toEqual(['blob:2']);
  expect(result.current.queued.map((q) => q.url)).toEqual(['blob:1', 'blob:3']);
  unmount();
  expect(revoked()).toEqual(['blob:2', 'blob:1', 'blob:3']);
});

it('clear releases them all, once', () => {
  const { result, unmount } = renderHook(() => useQueuedPhotos(5, 'apiErrors.photos_limit'));
  act(() => result.current.add(list('a.jpg', 'b.jpg')));
  act(() => result.current.clear());
  expect(result.current.queued).toEqual([]);
  unmount();
  expect(revoked()).toEqual(['blob:1', 'blob:2']);
});
