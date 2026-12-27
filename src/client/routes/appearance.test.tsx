import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import i18n, { initI18n } from '../i18n';
import { getPreferences, resetPreferences, setPreferences } from '../lib/preferences';

const ME = {
  displayName: null,
  avatar: { kind: 'initials', illustration: null, photoUrl: null },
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

  it('puts the words in the bottom bar and takes them away, and remembers it', async () => {
    render(<App />);
    const words = await screen.findByRole('switch', { name: /Scritte sotto le icone/ });
    expect(words).not.toBeChecked();
    await userEvent.click(words);
    expect(words).toBeChecked();
    expect(JSON.parse(localStorage.getItem('spuntino:prefs')!)).toMatchObject({ navWords: 'show' });
    await userEvent.click(words);
    expect(JSON.parse(localStorage.getItem('spuntino:prefs')!)).toMatchObject({ navWords: 'hide' });
  });

  it('chooses what the places show, on a sample that changes with it', async () => {
    render(<App />);
    const city = await screen.findByRole('switch', { name: 'Città' });
    expect(screen.getAllByText('Pizzeria · Napoli')).toHaveLength(2);
    await userEvent.click(city);
    expect(city).not.toBeChecked();
    // Only the one of the general preview is left.
    expect(screen.getAllByText('Pizzeria · Napoli')).toHaveLength(1);
    expect(getPreferences().cardFields).toEqual(['photo', 'category', 'rating', 'visits']);
    await userEvent.click(city);
    expect(getPreferences().cardFields).toHaveLength(5);
  });

  it('chooses the two places of the bottom bar; taking the one of the other swaps them', async () => {
    render(<App />);
    const pick = async (menu: string, option: string) => {
      await userEvent.click(await screen.findByRole('combobox', { name: menu }));
      await userEvent.click(await screen.findByRole('option', { name: option }));
    };
    await pick('Secondo posto', 'Mappa');
    expect(getPreferences()).toMatchObject({ navSecond: 'map', navFourth: 'achievements' });
    await pick('Quarto posto', 'Mappa');
    expect(getPreferences()).toMatchObject({ navSecond: 'achievements', navFourth: 'map' });
  });

  it('the device stops following the account, and starts again', async () => {
    render(<App />);
    const sync = await screen.findByRole('switch', { name: /Uguale su tutti i dispositivi/ });
    expect(sync).toBeChecked();
    await userEvent.click(sync);
    expect(sync).not.toBeChecked();
    expect(JSON.parse(localStorage.getItem('spuntino:prefs-sync')!)).toMatchObject({ off: true });
    await userEvent.click(sync);
    expect(sync).toBeChecked();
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

describe('Appearance page with the keyboard', () => {
  let user = userEvent.setup();
  beforeEach(() => {
    user = userEvent.setup();
  });
  const radio = (name: string) => screen.getByRole('radio', { name });
  const tabStops = (group: string) => [
    ...screen.getByRole('radiogroup', { name: group }).querySelectorAll('[tabindex="0"]'),
  ];
  async function arrow(key: string, to: string) {
    await user.keyboard(`{${key}>}`);
    await waitFor(() => expect(radio(to)).toHaveFocus());
    await user.keyboard(`{/${key}}`);
  }

  it('ready-made themes: one stop for Tab, arrows choose', async () => {
    render(<App />);
    await screen.findByRole('radiogroup', { name: 'Temi pronti' });
    act(() => radio('Classico').focus());
    expect(tabStops('Temi pronti')).toEqual([radio('Classico')]);
    await arrow('ArrowRight', 'Trattoria');
    expect(getPreferences()).toMatchObject({ theme: 'crema', accent: 'pomodoro', rating: 'pizza' });
  });

  it('colours: the custom one is in the same group, and arrows never open the picker', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    render(<App />);
    await screen.findByRole('radiogroup', { name: 'Colore principale' });
    const custom = 'Scegli un colore personalizzato';
    act(() => radio('Arancio').focus());
    await arrow('ArrowLeft', custom);
    expect(tabStops('Colore principale')).toEqual([radio(custom)]);
    expect(click).not.toHaveBeenCalled();
    expect(getPreferences().accent).toBe('arancio');

    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(click).toHaveBeenCalledTimes(2);
    fireEvent.change(document.querySelector('input[type="color"]')!, { target: { value: '#3770df' } });
    await waitFor(() => expect(getPreferences().accent).toBe('custom'));
    expect(radio(custom)).toHaveAttribute('aria-checked', 'true');
    click.mockRestore();
  });

  it('a colour chosen before comes back with the arrows', async () => {
    setPreferences({ accentCustom: '#3770df' });
    setPreferences({ accent: 'arancio' });
    render(<App />);
    await screen.findByRole('radiogroup', { name: 'Colore principale' });
    act(() => radio('Arancio').focus());
    await arrow('ArrowLeft', 'Scegli un colore personalizzato');
    expect(getPreferences().accent).toBe('custom');
  });
});
