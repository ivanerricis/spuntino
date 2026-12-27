import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallCard } from '@/components/install-card';
import { OfflineNotice } from '@/components/offline';
import { UpdatePrompt } from '@/components/pwa-update';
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
import { noteServerAnswer, resetServerUpdateForTests } from './server-update';
import { watchTyping } from './unsaved';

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
  resetServerUpdateForTests();
  wb.handlers.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  setOnline(true);
});

watchInstall();
watchTyping();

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
  const newVersion = async () => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
    await registerServiceWorker();
    expect(wb.register).toHaveBeenCalledOnce();
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <UpdatePrompt />
        <Toaster />
        <input aria-label="Nome" />
        <input aria-label="Cerca" type="search" />
      </QueryClientProvider>,
    );
    act(() => wb.handlers.get('waiting')?.());
    return qc;
  };

  it('reloads by itself once the server runs the new version and its update is over', async () => {
    await newVersion();
    // The answer of the server decides: a release put back must not load the app of the other one.
    act(() => noteServerVersion('0.0.0-test'));
    expect(wb.messageSkipWaiting).not.toHaveBeenCalled();
    act(() => {
      noteServerAnswer('running');
      noteServerVersion('9.9.9');
    });
    expect(wb.messageSkipWaiting).not.toHaveBeenCalled();
    // A search is not something to lose.
    await userEvent.type(screen.getByRole('searchbox', { name: 'Cerca' }), 'pizza');
    act(() => noteServerAnswer(null));
    expect(wb.messageSkipWaiting).toHaveBeenCalledOnce();
  });

  it('with something being typed offers "Aggiorna", and reloads when nothing can be lost', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setInterval', 'clearInterval'] });
    try {
      await newVersion();
      const name = screen.getByRole('textbox', { name: 'Nome' });
      await userEvent.type(name, 'Sorbillo');
      act(() => noteServerVersion('9.9.9'));
      act(() => void vi.advanceTimersByTime(6000));
      expect(await screen.findByText('Nuova versione disponibile')).toBeInTheDocument();
      expect(wb.messageSkipWaiting).not.toHaveBeenCalled();
      await userEvent.clear(name);
      act(() => void vi.advanceTimersByTime(20_000));
      expect(wb.messageSkipWaiting).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('"Aggiorna" applies it at once', async () => {
    await newVersion();
    await userEvent.type(screen.getByRole('textbox', { name: 'Nome' }), 'Sorbillo');
    act(() => noteServerVersion('9.9.9'));
    expect(wb.messageSkipWaiting).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: 'Aggiorna' }));
    expect(wb.messageSkipWaiting).toHaveBeenCalledOnce();
  });

  it('reloads also when another tab has already let the new version in', async () => {
    const reload = vi.fn();
    const win = { navigator: { serviceWorker: {} }, location: { reload }, setInterval: vi.fn() };
    await registerServiceWorker(win as unknown as Window);
    // The other tab did it: here something may still be typed.
    wb.handlers.get('controlling')?.();
    expect(reload).not.toHaveBeenCalled();
    applyUpdate();
    expect(reload).toHaveBeenCalledOnce();
    expect(wb.messageSkipWaiting).not.toHaveBeenCalled();
  });

  it('reloads when the version it let in takes over', async () => {
    const reload = vi.fn();
    const win = { navigator: { serviceWorker: {} }, location: { reload }, setInterval: vi.fn() };
    await registerServiceWorker(win as unknown as Window);
    applyUpdate();
    expect(wb.messageSkipWaiting).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    wb.handlers.get('controlling')?.();
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each(['dialog', 'a form that asks before leaving', 'a save going on'])('waits for %s', async (what) => {
    const qc = await newVersion();
    const guard = (e: Event) => e.preventDefault();
    let box: HTMLElement | undefined;
    if (what === 'dialog') {
      box = document.body.appendChild(document.createElement('div'));
      box.setAttribute('role', 'dialog');
    } else if (what === 'a save going on') vi.spyOn(qc, 'isMutating').mockReturnValue(1);
    else window.addEventListener('beforeunload', guard);
    act(() => noteServerVersion('9.9.9'));
    box?.remove();
    window.removeEventListener('beforeunload', guard);
    expect(wb.messageSkipWaiting).not.toHaveBeenCalled();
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
