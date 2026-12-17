import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import i18n, { initI18n } from '../i18n';
import { getPreferences, resetPreferences } from '../lib/preferences';

const ME = {
  id: 'u1',
  username: 'mario',
  role: 'user',
  twoFactorEnabled: false,
  show2faReminder: false,
  elevatedUntil: null,
  locale: 'it',
  step: 'done',
};

beforeAll(() => {
  initI18n('it');
});
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/auth/me'
        ? new Response(JSON.stringify(ME))
        : new Response(JSON.stringify({ error: { code: 'not_found' } }), { status: 404 }),
    ),
  );
  window.history.pushState({}, '', '/impostazioni/aspetto');
});
afterEach(async () => {
  vi.unstubAllGlobals();
  resetPreferences();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
});

describe('Appearance page', () => {
  it('applies every choice to <html> at once', async () => {
    render(<App />);
    const html = document.documentElement;
    await userEvent.click(await screen.findByRole('radio', { name: 'Scuro' }));
    expect(html).toHaveClass('dark');
    await userEvent.click(screen.getByRole('radio', { name: /Grande$/ }));
    expect(html.dataset.text).toBe('lg');
    await userEvent.click(screen.getByRole('radio', { name: 'Compatta' }));
    expect(html.dataset.density).toBe('compact');
    await userEvent.click(screen.getByRole('switch', { name: /Riduci animazioni/ }));
    expect(html.dataset.motion).toBe('reduce');
    await userEvent.click(screen.getByRole('switch', { name: /Font ad alta leggibilità/ }));
    expect(html.dataset.font).toBe('hyperlegible');
  });

  it('picks order, view and maps app from their menus', async () => {
    render(<App />);
    const pick = async (menu: string, option: string) => {
      await userEvent.click(await screen.findByRole('combobox', { name: menu }));
      await userEvent.click(await screen.findByRole('option', { name: option }));
    };
    await pick("Ordine dell'elenco", 'Nome (A-Z)');
    await pick("Vista dell'elenco", '2 colonne');
    await pick('App di mappe', 'Waze');
    expect(getPreferences()).toMatchObject({ sort: 'name', listView: '2', maps: 'waze' });
    expect(screen.getByRole('combobox', { name: 'App di mappe' })).toHaveTextContent('Waze');
  });

  it('restores the defaults and says so', async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole('radio', { name: 'Scuro' }));
    await userEvent.click(screen.getByRole('button', { name: 'Ripristina predefinite' }));
    expect(await screen.findByText('Aspetto ripristinato.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Sistema' })).toHaveAttribute('aria-checked', 'true');
  });

  it('the other sections open from the navigation', async () => {
    window.history.pushState({}, '', '/profilo');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Profilo', level: 1 })).toBeInTheDocument();
    for (const [link, heading] of [
      ['Da visitare', 'Da visitare'],
      ['Traguardi', 'Traguardi'],
    ] as const) {
      const [first] = screen.getAllByRole('link', { name: link });
      await userEvent.click(first!);
      expect(await screen.findByRole('heading', { name: heading, level: 1 })).toBeInTheDocument();
    }
  });
});
