import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import i18n, { initI18n } from '@/i18n';
import PlaceMap from './place-map';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  await i18n.changeLanguage('it');
});

const config = { tileUrl: '/t/{z}/{x}/{y}.png', attribution: 'OSM', geocodingEnabled: true, suggestEnabled: false };

describe('PlaceMap', () => {
  it('shows the attribution without the HTML an admin may have written', () => {
    const attribution = '<h1>A</h1> <a href="javascript:x()">B</a>';
    render(<PlaceMap config={{ ...config, attribution }} coords={{ lat: 45, lng: 9 }} label="Mappa" />);
    expect(screen.getByText('A B')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'B' })).not.toBeInTheDocument();
  });

  it('names the zoom buttons in the language of the app, also after it changes', async () => {
    render(<PlaceMap config={config} coords={{ lat: 45, lng: 9 }} label="Mappa" />);
    const zoomIn = screen.getByRole('button', { name: 'Ingrandisci la mappa' });
    expect(zoomIn).toHaveAttribute('title', 'Ingrandisci la mappa');
    expect(screen.getByRole('button', { name: 'Rimpicciolisci la mappa' })).toBeInTheDocument();
    const map = screen.getByRole('region', { name: 'Mappa' });
    await act(async () => void (await i18n.changeLanguage('en')));
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ingrandisci la mappa' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Mappa' })).toBe(map);
  });
});
