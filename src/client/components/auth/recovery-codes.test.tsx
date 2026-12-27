import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { hasUnsaved } from '@/lib/unsaved';
import { RecoveryCodes } from './recovery-codes';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => vi.restoreAllMocks());

const CODES = ['AAAAA-BBBBB', 'CCCCC-DDDDD', 'EEEEE-FFFFF'];

describe('RecoveryCodes', () => {
  it('lists the codes and goes on only after "I saved them"', async () => {
    const onDone = vi.fn();
    expect(hasUnsaved()).toBe(false);
    const { unmount } = render(<RecoveryCodes codes={CODES} onDone={onDone} doneLabel="Fatto" />);
    // Shown once: a new version of the app must not reload the page now.
    expect(hasUnsaved()).toBe(true);
    const list = screen.getByRole('list', { name: 'I tuoi codici di recupero' });
    expect(list.querySelectorAll('li')).toHaveLength(3);
    const done = screen.getByRole('button', { name: 'Fatto' });
    expect(done).toBeDisabled();
    await userEvent.click(screen.getByRole('switch', { name: 'Ho salvato i codici in un posto sicuro' }));
    expect(done).toBeEnabled();
    await userEvent.click(done);
    expect(onDone).toHaveBeenCalledTimes(1);
    unmount();
    expect(hasUnsaved()).toBe(false);
  });

  it('copies all the codes, one per line', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<RecoveryCodes codes={CODES} onDone={() => {}} doneLabel="Fatto" />);
    await userEvent.click(screen.getByRole('button', { name: 'Copia i codici' }));
    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'));
    expect(await screen.findByText('Copiato')).toBeInTheDocument();
  });

  it('says so when copying fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
      configurable: true,
    });
    render(<RecoveryCodes codes={CODES} onDone={() => {}} doneLabel="Fatto" />);
    await userEvent.click(screen.getByRole('button', { name: 'Copia i codici' }));
    expect(await screen.findByText('Copia non riuscita')).toBeInTheDocument();
  });

  it('downloads a text file with a header and the codes', async () => {
    let blob: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      blob = b as Blob;
      return 'blob:codes';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('spuntino-codici-recupero.txt');
      expect(this.href).toBe('blob:codes');
    });
    render(<RecoveryCodes codes={CODES} onDone={() => {}} doneLabel="Fatto" />);
    await userEvent.click(screen.getByRole('button', { name: 'Scarica come file' }));
    expect(click).toHaveBeenCalledTimes(1);
    const text = await blob!.text();
    expect(text).toBe(`Spuntino: codici di recupero. Ogni codice vale una volta sola.\n\n${CODES.join('\n')}\n`);
    expect(await screen.findByText('File scaricato')).toBeInTheDocument();
  });
});
