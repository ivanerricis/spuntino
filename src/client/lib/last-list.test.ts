import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { rememberList, useLastList } from './last-list';

const back = () => renderHook(() => useLastList()).result.current.to;

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it('goes back to the last list seen, "I tuoi luoghi" when there is none', () => {
  expect(back()).toBe('/');
  rememberList('to_visit');
  expect(back()).toBe('/da-visitare');
  rememberList('all');
  expect(back()).toBe('/');
});

it('with the storage blocked it still goes back to a list', () => {
  const blocked = () => {
    throw new DOMException('blocked', 'SecurityError');
  };
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
  expect(() => rememberList('to_visit')).not.toThrow();
  expect(back()).toBe('/');
});
