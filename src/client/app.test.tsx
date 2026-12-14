import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import i18n, { initI18n } from './i18n';

beforeAll(() => {
  initI18n('it');
});
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ name: 'spuntino', version: '0.1.0' }))),
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await i18n.changeLanguage('it');
  document.documentElement.classList.remove('dark');
});

describe('App', () => {
  it('renders the shell with a reserved status region and the home page', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Benvenuto in Spuntino' })).toBeInTheDocument();
    const status = screen.getByTestId('status-region');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveClass('h-10');
  });

  it('switches language from the header', async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /Lingua: English/ }));
    expect(await screen.findByRole('heading', { name: 'Welcome to Spuntino' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
  });

  it('shows the 404 page for unknown routes', async () => {
    window.history.pushState({}, '', '/non-esiste');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pagina non trovata' })).toBeInTheDocument();
  });

  it('follows the theme class applied on <html>', async () => {
    const { useResolvedTheme } = await import('./lib/preferences');
    function Probe() {
      return <span data-testid="theme">{useResolvedTheme()}</span>;
    }
    render(<Probe />);
    expect(screen.getByTestId('theme')).toHaveTextContent('light');
    document.documentElement.classList.add('dark');
    await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('dark'));
  });
});
