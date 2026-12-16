import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { TwoFactorSetup } from './two-factor-setup';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string) => json({ error: { code, message: 'x', requestId: 'r' } }, status);
const SETUP = {
  otpauthUri: 'otpauth://totp/Spuntino:mario?secret=JBSWY3DPEHPK3PXP&issuer=Spuntino',
  qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
  secret: 'JBSW Y3DP EHPK 3PXP',
};

function mount(
  routes: Record<string, (body: unknown) => Response | Promise<Response>>,
  props: { onCancel?: () => void } = {},
) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${url}`;
      calls.push(key);
      const handler = routes[key];
      return handler ? handler(init?.body ? JSON.parse(init.body as string) : undefined) : err(404, 'not_found');
    }),
  );
  const onDone = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TwoFactorSetup onDone={onDone} {...props} />
    </QueryClientProvider>,
  );
  return { calls, onDone };
}

describe('TwoFactorSetup', () => {
  it('shows QR, app link and key, then the recovery codes after a good code', async () => {
    const confirm = vi.fn((_: unknown) => json({ recoveryCodes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'] }));
    const { calls, onDone } = mount({
      'POST /api/auth/2fa/setup': () => json(SETUP),
      'POST /api/auth/2fa/confirm': confirm,
    });
    expect(
      await screen.findAllByRole('img', { name: "Codice QR da inquadrare con l'app di autenticazione" }),
    ).not.toHaveLength(0);
    expect(screen.getByRole('link', { name: "Apri nell'app di autenticazione" })).toHaveAttribute(
      'href',
      SETUP.otpauthUri,
    );
    expect(screen.getAllByText(SETUP.secret).length).toBeGreaterThan(0);

    const field = screen.getByLabelText('Codice a 6 cifre');
    expect(field).toBeEnabled();
    await userEvent.type(field, '12 34 56');
    expect(confirm).toHaveBeenCalledWith({ code: '123456' });
    expect(await screen.findByRole('heading', { name: 'I tuoi codici di recupero' })).toBeInTheDocument();
    // One setup request only, even if React renders twice.
    expect(calls.filter((c) => c === 'POST /api/auth/2fa/setup')).toHaveLength(1);

    await userEvent.click(screen.getByRole('switch', { name: 'Ho salvato i codici in un posto sicuro' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continua' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('a wrong code shows the error and empties the field for another try', async () => {
    mount({
      'POST /api/auth/2fa/setup': () => json(SETUP),
      'POST /api/auth/2fa/confirm': () => err(400, 'auth.invalid_code'),
    });
    const field = await screen.findByLabelText('Codice a 6 cifre');
    await waitFor(() => expect(field).toBeEnabled());
    await userEvent.type(field, '000000');
    expect(await screen.findByText('Codice non valido.')).toBeInTheDocument();
    await waitFor(() => expect(field).toHaveValue(''));
    expect(field).toHaveAttribute('aria-invalid', 'true');
  });

  it('when the setup cannot start, explains why and retries', async () => {
    let fail = true;
    mount({
      'POST /api/auth/2fa/setup': () => (fail ? err(409, 'auth.2fa_already_enabled') : json(SETUP)),
    });
    expect(await screen.findByText('La verifica in due passaggi è già attiva.')).toHaveAttribute('role', 'alert');
    expect(screen.getByLabelText('Codice a 6 cifre')).toBeDisabled();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Riprova' }));
    await waitFor(() => expect(screen.getByLabelText('Codice a 6 cifre')).toBeEnabled());
    expect(screen.queryByText('La verifica in due passaggi è già attiva.')).not.toBeInTheDocument();
  });

  it('can be cancelled when the caller allows it', async () => {
    const onCancel = vi.fn();
    mount({ 'POST /api/auth/2fa/setup': () => json(SETUP) }, { onCancel });
    await userEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
