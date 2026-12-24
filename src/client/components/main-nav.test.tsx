import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { initI18n } from '../i18n';
import { resetPreferences, setPreferences } from '../lib/preferences';
import { MainNav } from './main-nav';
import { TooltipProvider } from './ui/tooltip';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => act(() => resetPreferences()));

const open = (variant: 'bottom' | 'side') =>
  render(
    <TooltipProvider>
      <MemoryRouter>
        <MainNav variant={variant} />
      </MemoryRouter>
    </TooltipProvider>,
  );
const NAMES = ['Luoghi', 'Da visitare', 'Aggiungi', 'Traguardi', 'Profilo'];

it('the bottom bar shows the words, and drops them only from sight when they are switched off', () => {
  open('bottom');
  for (const name of NAMES) expect(screen.getByText(name)).not.toHaveClass('sr-only');
  act(() => setPreferences({ navLabels: 'hide' }));
  for (const name of NAMES) expect(screen.getByText(name)).toHaveClass('sr-only');
  // Screen readers and voice control still find every link by its name.
  expect(within(screen.getByRole('navigation')).getAllByRole('link')).toHaveLength(NAMES.length);
  for (const name of NAMES) expect(screen.getByRole('link', { name })).toBeInTheDocument();
});

it('the sidebar of computers keeps its words', () => {
  act(() => setPreferences({ navLabels: 'hide' }));
  open('side');
  for (const name of NAMES) expect(screen.getByText(name)).not.toHaveClass('sr-only');
});
