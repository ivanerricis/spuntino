import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, expect, it } from 'vitest';
import type { PlaceSummary } from '@shared/places';
import { initI18n } from '../../i18n';
import { resetPreferences, setPreferences } from '../../lib/preferences';
import { PLACE, summary } from '../../test/harness';
import { PlaceCard } from './place-card';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => act(() => resetPreferences()));

const place: PlaceSummary = { ...summary(PLACE), city: 'Napoli', status: 'visited', rating: 4.5, visitCount: 3 };
const open = (p = place, layout: 'row' | 'card' = 'row') =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ul>
          <PlaceCard place={p} category={undefined} categoryName="Pizzeria" layout={layout} onVisit={() => undefined} />
        </ul>
      </MemoryRouter>
    </QueryClientProvider>,
  );

it('shows everything until the user chooses', () => {
  open();
  expect(screen.getByText('Pizzeria · Napoli')).toBeInTheDocument();
  expect(screen.getByText('4,5')).toBeInTheDocument();
  expect(screen.getByText('×3')).toBeInTheDocument();
});

it.each(['row', 'card'] as const)('with every field off only the name and the status are left (%s)', (layout) => {
  setPreferences({ cardFields: [] });
  open(place, layout);
  expect(screen.getByRole('link', { name: place.name })).toBeInTheDocument();
  expect(screen.getByText('Visitato')).toBeInTheDocument();
  for (const text of [/Pizzeria/, /Napoli/, '4,5', '×3']) expect(screen.queryByText(text)).not.toBeInTheDocument();
});

it('shows only the fields chosen, without loose separators', () => {
  setPreferences({ cardFields: ['city', 'visits'] });
  open();
  expect(screen.getByText('Napoli')).toBeInTheDocument();
  expect(screen.getByText('×3')).toBeInTheDocument();
  expect(screen.queryByText('4,5')).not.toBeInTheDocument();
});

it('shows the tags only when they are switched on', () => {
  const tagged = { ...place, tags: ['Con amici', 'Economico'] };
  const { unmount } = open(tagged);
  expect(screen.queryByText('Con amici')).not.toBeInTheDocument();
  unmount();
  setPreferences({ cardFields: ['tags'] });
  open(tagged);
  expect(screen.getByRole('list', { name: 'Etichette' })).toHaveTextContent('Con amiciEconomico');
});

it('a place still to visit always says so, with the button to tick it off', () => {
  setPreferences({ cardFields: [] });
  open({ ...place, status: 'to_visit', rating: null, visitCount: 0 });
  expect(screen.getByText('Da visitare')).toBeInTheDocument();
  expect(screen.getByRole('button')).toBeInTheDocument();
});
