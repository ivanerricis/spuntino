import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { createBrowserRouter, Route, RouterProvider, Routes } from 'react-router';
import { AppShell } from '@/components/app-shell';
import { AuthGate } from '@/components/auth/auth-gate';
import { ErrorBoundary, ErrorScreen } from '@/components/error-screen';
import { UpdatePrompt } from '@/components/pwa-update';
import { RestoreWatcher } from '@/components/restore-watcher';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AdminAuditPage } from '@/routes/admin/audit';
import { AdminBackupPage } from '@/routes/admin/backup';
import { AdminUpdatesPage } from '@/routes/admin/updates';
import { AdminEmailPage } from '@/routes/admin/email';
import { AdminMapsPage } from '@/routes/admin/maps';
import { AdminSummaryPage } from '@/routes/admin/summary';
import { AdminUserPage } from '@/routes/admin/user-detail';
import { AdminUsersPage } from '@/routes/admin/users';
import { AppearancePage } from '@/routes/appearance';
import { NotFoundPage } from '@/routes/not-found';
import { CommonCategoriesPage, MyCategoriesPage } from '@/routes/categories';
import { PlaceDetailPage } from '@/routes/place-detail';
import { AddPlacePage, EditPlacePage } from '@/routes/place-form';
import { HomePage, PlacesPage } from '@/routes/places';
import { AchievementsPage } from '@/routes/placeholders';
import { TrashPage } from '@/routes/trash';
import { ProfilePage } from '@/routes/profile';
import { SecurityPage } from '@/routes/security';
import { SettingsPage } from '@/routes/settings';
import { ApiRequestError } from '@/lib/api';
import { handleAuthError } from '@/lib/auth';

/** Everything that depends on the address. */
function Pages() {
  return (
    <AuthGate>
      <AppShell>
        <Routes>
          <Route index element={<HomePage />} />
          <Route path="da-visitare" element={<PlacesPage key="to_visit" mode="to_visit" />} />
          <Route path="aggiungi" element={<AddPlacePage />} />
          <Route path="luoghi/:id" element={<PlaceDetailPage />} />
          <Route path="luoghi/:id/modifica" element={<EditPlacePage />} />
          <Route path="cestino" element={<TrashPage />} />
          <Route path="traguardi" element={<AchievementsPage />} />
          <Route path="profilo" element={<ProfilePage />} />
          <Route path="impostazioni" element={<SettingsPage />} />
          <Route path="impostazioni/aspetto" element={<AppearancePage />} />
          <Route path="impostazioni/sicurezza/:section?" element={<SecurityPage />} />
          <Route path="impostazioni/categorie" element={<MyCategoriesPage />} />
          <Route path="impostazioni/categorie-comuni" element={<CommonCategoriesPage />} />
          <Route path="impostazioni/amministrazione" element={<AdminSummaryPage />} />
          <Route path="impostazioni/amministrazione/utenti" element={<AdminUsersPage />} />
          <Route path="impostazioni/amministrazione/utenti/:id" element={<AdminUserPage />} />
          <Route path="impostazioni/amministrazione/registro" element={<AdminAuditPage />} />
          <Route path="impostazioni/amministrazione/mappe" element={<AdminMapsPage />} />
          <Route path="impostazioni/amministrazione/email" element={<AdminEmailPage />} />
          <Route path="impostazioni/amministrazione/backup" element={<AdminBackupPage />} />
          <Route path="impostazioni/amministrazione/aggiornamenti" element={<AdminUpdatesPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </AppShell>
    </AuthGate>
  );
}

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
  // A data router, so a form can hold a navigation back (useBlocker). It catches the render errors of the pages
  // itself, hence the errorElement besides the boundary around the providers.
  const [router] = useState(() =>
    createBrowserRouter([{ path: '*', element: <Pages />, errorElement: <ErrorScreen /> }]),
  );
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
          {/* Outside the gate: a restore signs everybody out while it is being followed. */}
          <RestoreWatcher />
          <UpdatePrompt />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
