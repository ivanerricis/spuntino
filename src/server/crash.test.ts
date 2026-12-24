import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { exitOnCrash } from './crash';

it.each([
  ['uncaughtException', 'errore non gestito'],
  ['unhandledRejection', 'promise non gestita'],
])('%s: logged, then the process stops', (event, message) => {
  const target = new EventEmitter();
  const fatal = vi.fn();
  const exit = vi.fn();
  exitOnCrash({ fatal }, target as unknown as NodeJS.Process, exit);
  const err = new Error('boom');
  target.emit(event, err);
  expect(fatal).toHaveBeenCalledExactlyOnceWith({ err }, message);
  expect(exit).toHaveBeenCalledExactlyOnceWith(1);
});
