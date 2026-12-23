import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { ME_KEY } from '@/lib/auth';
import { ReauthDialog } from './reauth-dialog';

beforeAll(() => {
  initI18n('it');
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function open(twoFactorEnabled: boolean) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient();
  client.setQueryData(ME_KEY, { username: 'mario', twoFactorEnabled });
  const onConfirmed = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <ReauthDialog open onConfirmed={onConfirmed} onCancel={() => {}} />
    </QueryClientProvider>,
  );
  return { fetchMock, onConfirmed };
}

describe('ReauthDialog', () => {
  it('asks only the password when 2FA is off, with no recovery link', async () => {
    const { fetchMock, onConfirmed } = open(false);
    expect(screen.queryByRole('button', { name: /codice di recupero/ })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Password'), 'la mia password lunga');
    await userEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalled());
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toEqual({ password: 'la mia password lunga' });
  });

  it('waits for the password when the code comes first, and never sends without a code', async () => {
    const { fetchMock } = open(true);
    // A form submitted around the browser checks (no code typed yet) is still refused.
    await userEvent.type(screen.getByLabelText('Password'), 'la mia password lunga');
    fireEvent.submit(screen.getByLabelText('Password').closest('form')!);
    expect(screen.getByRole('alert')).toHaveTextContent(/6 cifre/);
    await userEvent.clear(screen.getByLabelText('Password'));
    await userEvent.type(screen.getByLabelText('Codice a 6 cifre'), '123456');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
