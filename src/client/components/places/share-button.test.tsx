import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlaceDto } from '@shared/places';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { ShareButton } from './share-button';
import { shareText } from './share-text';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.restoreAllMocks();
  toastError.mockReset();
  Reflect.deleteProperty(navigator, 'share');
});

const PLACE = {
  name: 'Da Gino',
  address: 'Via Roma 1',
  city: 'Napoli',
  coords: null,
  rating: 4,
  status: 'visited',
  review: 'segreta',
  notes: 'privatissime',
} as unknown as PlaceDto;

function setClipboard(writeText: (t: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

describe('shareText', () => {
  it('has name, category, stars, address and a map link, and nothing private', () => {
    const text = shareText(PLACE, 'Pizzeria');
    const [first, where, link] = text.split('\n');
    expect(first).toBe('Da Gino · Pizzeria ★★★★');
    // Half stars: whole stars and a "½".
    expect(shareText({ ...PLACE, rating: 3.5 }, 'Pizzeria')).toContain('Da Gino · Pizzeria ★★★½');
    expect(shareText({ ...PLACE, rating: 0.5 }, 'Pizzeria')).toContain('Da Gino · Pizzeria ½');
    expect(where).toBe('Via Roma 1, Napoli');
    expect(link).toContain('query=Da%20Gino%2C%20Via%20Roma%201%2C%20Napoli');
    expect(text).not.toMatch(/segreta|privatissime/);
  });

  it('no stars before the visit, coordinates when known, no empty lines', () => {
    const text = shareText(
      { ...PLACE, status: 'to_visit', rating: null, address: null, city: null, coords: { lat: 40.85, lng: 14.26 } },
      'Pizzeria',
    );
    expect(text.split('\n')).toEqual(['Da Gino · Pizzeria', expect.stringContaining('query=40.85%2C14.26')]);
  });
});

describe('ShareButton', () => {
  it('uses the share sheet when there is one', async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);
    render(<ShareButton place={PLACE} category="Pizzeria" />);
    await userEvent.click(screen.getByRole('button', { name: 'Condividi' }));
    expect(share).toHaveBeenCalledWith({ title: 'Da Gino', text: shareText(PLACE, 'Pizzeria') });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('closing the share sheet does nothing else', async () => {
    Object.defineProperty(navigator, 'share', {
      value: vi.fn(async () => {
        throw new DOMException('closed', 'AbortError');
      }),
      configurable: true,
    });
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);
    render(<ShareButton place={PLACE} category="Pizzeria" />);
    await userEvent.click(screen.getByRole('button', { name: 'Condividi' }));
    expect(writeText).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('without a share sheet copies the text and says so to screen readers', async () => {
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);
    render(<ShareButton place={PLACE} category="Pizzeria" />);
    await userEvent.click(screen.getByRole('button', { name: 'Condividi' }));
    expect(writeText).toHaveBeenCalledWith(shareText(PLACE, 'Pizzeria'));
    expect(await screen.findByText('Testo copiato: incollalo dove vuoi')).toBeInTheDocument();
  });

  it('when even copying fails, shows an error', async () => {
    setClipboard(async () => {
      throw new Error('denied');
    });
    render(<ShareButton place={PLACE} category="Pizzeria" />);
    await userEvent.click(screen.getByRole('button', { name: 'Condividi' }));
    expect(toastError).toHaveBeenCalledWith('Non riesco a condividere da questo dispositivo.');
  });
});
