import { act, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { initI18n } from '../i18n';
import { resetPreferences, setPreferences } from '../lib/preferences';
import { ME_KEY } from '../lib/auth';
import { ME } from '../test/harness';
import { MainNav } from './main-nav';
import { TooltipProvider } from './ui/tooltip';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => act(() => resetPreferences()));

const open = (variant: 'bottom' | 'side', at = '/') => {
  const client = new QueryClient();
  client.setQueryData(ME_KEY, { ...ME, displayName: 'Ada Lovelace', avatar: { kind: 'initials' } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[at]}>
          <MainNav variant={variant} />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
};
const NAMES = ['Luoghi', 'Da visitare', 'Aggiungi', 'Traguardi', 'Profilo'];

it('the bottom bar shows icons, with the words only for screen readers until they are switched on', () => {
  open('bottom');
  for (const name of NAMES) expect(screen.getByText(name)).toHaveClass('sr-only');
  // Screen readers and voice control still find every link by its name.
  expect(within(screen.getByRole('navigation')).getAllByRole('link')).toHaveLength(NAMES.length);
  for (const name of NAMES) expect(screen.getByRole('link', { name })).toBeInTheDocument();
  act(() => setPreferences({ navWords: 'show' }));
  for (const name of NAMES) expect(screen.getByText(name)).not.toHaveClass('sr-only');
});

it("the profile is the user's own picture in the bottom bar, an icon in the sidebar", () => {
  const { unmount } = open('bottom');
  expect(screen.getByText('AL')).toBeInTheDocument();
  unmount();
  open('side');
  expect(screen.queryByText('AL')).not.toBeInTheDocument();
});

it('the sidebar of computers keeps its words', () => {
  open('side');
  for (const name of NAMES) expect(screen.getByText(name)).not.toHaveClass('sr-only');
});

const current = () => screen.getAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page');

it('the user chooses the second and the fourth place of the bottom bar; the sidebar stays as it is', () => {
  setPreferences({ navSecond: 'map', navFourth: 'trash' });
  const { unmount } = open('bottom');
  expect(screen.getAllByRole('link').map((l) => l.textContent)).toEqual([
    'Luoghi',
    'Mappa',
    'Aggiungi',
    'Cestino',
    'ALProfilo',
  ]);
  unmount();
  open('side');
  for (const name of NAMES) expect(screen.getByRole('link', { name })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Mappa' })).not.toBeInTheDocument();
});

it('the map in the bar and "Luoghi" are never the current page together', () => {
  setPreferences({ navSecond: 'map' });
  const { unmount } = open('bottom', '/?vista=mappa');
  expect(current().map((l) => l.textContent)).toEqual(['Mappa']);
  unmount();
  open('bottom', '/');
  expect(current().map((l) => l.textContent)).toEqual(['Luoghi']);
});

it('a list left out of the bar keeps "Luoghi" highlighted', () => {
  setPreferences({ navSecond: 'map' });
  const { unmount } = open('bottom', '/da-visitare');
  expect(screen.getByRole('link', { name: 'Luoghi' })).toHaveClass('bg-accent');
  unmount();
  act(() => resetPreferences());
  open('bottom', '/da-visitare');
  expect(screen.getByRole('link', { name: 'Luoghi' })).not.toHaveClass('bg-accent');
});
