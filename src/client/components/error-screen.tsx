import { Component, type ReactNode } from 'react';
import i18n from '@/i18n';

/**
 * Shown when rendering fails. It must not depend on anything that may be what failed: no router, query or tooltip
 * context, a plain link and the i18n instance itself. The reload also picks up the new files after an update,
 * when a page loaded on demand is no longer on the server.
 */
export function ErrorScreen() {
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div role="alert" className="flex max-w-sm flex-col items-center gap-4 text-center">
        <h1 className="font-heading text-2xl font-semibold text-balance">{i18n.t('crash.title')}</h1>
        <p className="text-pretty text-muted-foreground">{i18n.t('crash.text')}</p>
        <button
          type="button"
          className="min-h-11 rounded-md bg-primary-fill px-6 font-semibold text-primary-foreground"
          onClick={() => window.location.reload()}
        >
          {i18n.t('crash.reload')}
        </button>
        <a href="/" className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
          {i18n.t('crash.home')}
        </a>
      </div>
    </main>
  );
}

/** For errors outside the router's own screens (providers, toasts, update prompt). Logs nothing of its own. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? <ErrorScreen /> : this.props.children;
  }
}
