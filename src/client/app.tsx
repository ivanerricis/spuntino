import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { AppShell } from '@/components/app-shell';
import { AuthGate } from '@/components/auth/auth-gate';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppearancePage } from '@/routes/appearance';
import { NotFoundPage } from '@/routes/not-found';
import { AchievementsPage, AddPlacePage, PlacesPage, ToVisitPage } from '@/routes/placeholders';
import { ProfilePage } from '@/routes/profile';
import { SecurityPage } from '@/routes/security';
import { SettingsPage } from '@/routes/settings';
import { ApiRequestError } from '@/lib/api';
import { handleAuthError } from '@/lib/auth';

export function App() {
  const [queryClient] = useState(() => {
    // Any call answering "session expired" or "finish the sign-in step first" sends the user back to the gate.
    const client: QueryClient = new QueryClient({
      queryCache: new QueryCache({ onError: (err) => handleAuthError(client, err) }),
      mutationCache: new MutationCache({ onError: (err) => handleAuthError(client, err) }),
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          // Auth errors are answers, not glitches: never retried.
          retry: (count, err) => count < 1 && !(err instanceof ApiRequestError && err.status < 500),
        },
      },
    });
    return client;
  });
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <BrowserRouter>
          <AuthGate>
            <AppShell>
              <Routes>
                <Route index element={<PlacesPage />} />
                <Route path="da-visitare" element={<ToVisitPage />} />
                <Route path="aggiungi" element={<AddPlacePage />} />
                <Route path="traguardi" element={<AchievementsPage />} />
                <Route path="profilo" element={<ProfilePage />} />
                <Route path="impostazioni" element={<SettingsPage />} />
                <Route path="impostazioni/aspetto" element={<AppearancePage />} />
                <Route path="impostazioni/sicurezza" element={<SecurityPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </AppShell>
          </AuthGate>
        </BrowserRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
