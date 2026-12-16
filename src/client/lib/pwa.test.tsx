import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallCard } from '@/components/install-card';
import { OfflineNotice, UpdatePrompt } from '@/components/pwa-update';
import { Toaster } from '@/components/ui/sonner';
import { initI18n } from '@/i18n';
import {
  applyUpdate,
  isIos,
  isStandalone,
  noteServerVersion,
  promptInstall,
  registerServiceWorker,
  resetPwaForTests,
  watchInstall,
} from './pwa';

const wb = vi.hoisted(() => {
  const handlers = new Map<string, () => void>();
  return {
    handlers,
    register: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    messageSkipWaiting: vi.fn(),
  };
});
vi.mock('workbox-window', () => ({
  Workbox: class {
    addEventListener(type: string, fn: () => void) {
      wb.handlers.set(type, fn);
    }
    register = wb.register;
    update = wb.update;
    messageSkipWaiting = wb.messageSkipWaiting;
  },
}));

initI18n('it');

function installPrompt(outcome: 'accepted' | 'dismissed') {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(async () => undefined),
    userChoice: Promise.resolve({ outcome }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
}

beforeEach(() => {
  resetPwaForTests();
  wb.handlers.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  setOnline(true);
});

watchInstall();

describe('install', () => {
  it('keeps the browser prompt for Settings and shows it once on request', async () => {
    const user = userEvent.setup();
    render(
      <>
        <InstallCard />
        <Toaster />
      </>,
    );
    expect(screen.queryByTestId('install-card')).toBeNull();
    const event = installPrompt('accepted');
    expect(event.defaultPrevented).toBe(true);
    await user.click(await screen.findByRole('button', { name: 'Installa' }));
    expect(event.prompt).toHaveBeenCalledOnce();
    expect(await screen.findByText('Spuntino è installata.')).toBeInTheDocument();
    expect(screen.queryByTestId('install-card')).toBeNull();
    expect(await promptInstall()).toBe(false); // used up
  });

  it('hides the card once installed', () => {
    render(<InstallCard />);
    installPrompt('dismissed');
    expect(screen.getByTestId('install-card')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('appinstalled'));
    });
    expect(screen.queryByTestId('install-card')).toBeNull();
  });

  it('explains Share → Add to Home Screen on iPhone', () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)');
    render(<InstallCard />);
    expect(screen.getByRole('heading', { name: "Installa l'app" })).toBeInTheDocument();
    expect(screen.getByText('Condividi')).toBeInTheDocument();
    expect(screen.getByText('Aggiungi alla schermata Home')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    ua.mockRestore();
  });

  it('recognises iPad and the standalone window', () => {
    expect(isIos({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 5 } as Navigator)).toBe(true);
    expect(isIos({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 0 } as Navigator)).toBe(false);
    const standalone = { matchMedia: () => ({ matches: true }), navigator: {} } as unknown as Window;
    expect(isStandalone(standalone)).toBe(true);
    const tab = { matchMedia: () => ({ matches: false }), navigator: {} } as unknown as Window;
    expect(isStandalone(tab)).toBe(false);
  });
});

describe('updates', () => {
  it('offers "Aggiorna" when a new version waits, and applies it only on request', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
    await registerServiceWorker();
    expect(wb.register).toHaveBeenCalledOnce();
    render(
      <>
        <UpdatePrompt />
        <Toaster />
      </>,
    );
    act(() => wb.handlers.get('waiting')?.());
    expect(await screen.findByText('Nuova versione disponibile')).toBeInTheDocument();
    expect(wb.messageSkipWaiting).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Aggiorna' }));
    expect(wb.messageSkipWaiting).toHaveBeenCalledOnce();
    expect(wb.handlers.has('controlling')).toBe(true);
  });

  it('looks for a new version once when the server reports another one', async () => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
    await registerServiceWorker();
    noteServerVersion('0.0.0-test'); // same as this build
    noteServerVersion(null);
    expect(wb.update).not.toHaveBeenCalled();
    noteServerVersion('9.9.9');
    noteServerVersion('9.9.9');
    expect(wb.update).toHaveBeenCalledOnce();
  });

  it('does nothing without service worker support', async () => {
    const nav = navigator as unknown as Record<string, unknown>;
    delete nav.serviceWorker;
    await registerServiceWorker();
    expect(wb.register).not.toHaveBeenCalled();
    expect(() => applyUpdate()).not.toThrow();
  });
});

describe('offline', () => {
  it('shows a notice while offline', () => {
    render(<OfflineNotice />);
    expect(screen.queryByText(/Sei offline/)).toBeNull();
    setOnline(false);
    expect(screen.getByText(/Sei offline/)).toBeInTheDocument();
    setOnline(true);
    expect(screen.queryByText(/Sei offline/)).toBeNull();
  });
});
