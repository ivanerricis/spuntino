import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { removeFiles, removePlaceFiles, removeUserFiles } from './storage';

describe('removing photo files', () => {
  it('a missing file is fine; a failure is logged and does not fail the request', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'spuntino-storage-'));
    const logger = { warn: vi.fn() };
    try {
      await removeFiles(logger, [path.join(root, 'gone.webp')]);
      await removePlaceFiles(logger, root, randomUUID());
      await removeUserFiles(logger, root, randomUUID());
      expect(logger.warn).not.toHaveBeenCalled();
      // A folder where a file should be: rm without "recursive" refuses it.
      const folder = path.join(root, 'folder.webp');
      await mkdir(folder);
      await expect(removeFiles(logger, [folder])).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith({ err: expect.any(Error) }, 'file non rimosso');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
