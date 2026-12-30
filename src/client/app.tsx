import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useState, type ReactElement } from 'react';
import { createBrowserRouter, Route, RouterProvider, Routes } from 'react-router';
import { AppShell } from '@/components/app-shell';
import { AuthGate } from '@/components/auth/auth-gate';
import { ErrorBoundary, ErrorScreen } from '@/components/error-screen';
import { OnlinePage } from '@/components/offline';
import { UpdatePrompt } from '@/components/pwa-update';
import { RestoreWatcher } from '@/components/restore-watcher';
import { Toaster } from '@/components/ui/sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AchievementsPage } from '@/routes/achievements';
import { AppearancePage } from '@/routes/appearance';
import { NotFoundPage } from '@/routes/not-found';
import { MyCategoriesPage } from '@/routes/categories';
import { CommonCategoriesPage } from '@/routes/common-categories';
import { PlaceDetailPage } from '@/routes/place-detail';
import { AddPlacePage, EditPlacePage } from '@/routes/place-form';
import { HomePage, PlacesPage } from '@/routes/places';
import { TrashPage } from '@/routes/trash';
import { ProfilePage } from '@/routes/profile';
import { SecurityPage } from '@/routes/security';
import { SettingsPage } from '@/routes/settings';
import { ApiRequestError } from '@/lib/api';
import { handleAuthError } from '@/lib/auth';

/** Used once or twice: a file of its own. */
const ImportPage = lazy(() => import('@/routes/import').then((m) => ({ default: m.ImportPage })));

/** The admin pages, one file of their own: only admins open them. */
const admin = () => import('@/routes/admin');
const AdminAuditPage = lazy(() => admin().then((m) => ({ default: m.AdminAuditPage })));
const AdminBackupPage = lazy(() => admin().then((m) => ({ default: m.AdminBackupPage })));
const AdminUpdatesPage = lazy(() => admin().then((m) => ({ default: m.AdminUpdatesPage })));
const AdminEmailPage = lazy(() => admin().then((m) => ({ default: m.AdminEmailPage })));
const AdminMapsPage = lazy(() => admin().then((m) => ({ default: m.AdminMapsPage })));
const AdminSummaryPage = lazy(() => admin().then((m) => ({ default: m.AdminSummaryPage })));
const AdminUserPage = lazy(() => admin().then((m) => ({ default: m.AdminUserPage })));
const AdminUsersPage = lazy(() => admin().then((m) => ({ default: m.AdminUsersPage })));

/** The shared lists, one file of their own: who has none never downloads them. */
const lists = () => import('@/routes/lists');
const ListsPage = lazy(() => lists().then((m) => ({ default: m.ListsPage })));
const InvitePage = lazy(() => lists().then((m) => ({ default: m.InvitePage })));
const ListPage = lazy(() => lists().then((m) => ({ default: m.ListPage })));
const AddToListPage = lazy(() => lists().then((m) => ({ default: m.AddToListPage })));
const ListPlacePage = lazy(() => lists().then((m) => ({ default: m.ListPlacePage })));
const EditListPlacePage = lazy(() => lists().then((m) => ({ default: m.EditListPlacePage })));

/** The pages that are not in the copy on the device. The key: going from one to another opens it anew. */
const online = (key: string, page: ReactElement) => <OnlinePage key={key}>{page}</OnlinePage>;

/** Everything that depends on the address. */
function Pages() {
  return (
    <AuthGate>
      <AppShell>
        <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
          <Routes>
            <Route index element={<HomePage />} />
            <Route path="da-visitare" element={<PlacesPage key="to_visit" mode="to_visit" />} />
            <Route path="aggiungi" element={online('addPlace', <AddPlacePage />)} />
            <Route path="importa" element={online('import', <ImportPage />)} />
            <Route path="luoghi/:id" element={<PlaceDetailPage />} />
            <Route path="luoghi/:id/modifica" element={online('editPlace', <EditPlacePage />)} />
            <Route path="cestino" element={online('trash', <TrashPage />)} />
            <Route path="liste" element={online('lists', <ListsPage />)} />
            <Route path="liste/invito" element={online('listInvite', <InvitePage />)} />
            <Route path="liste/:id" element={online('list', <ListPage />)} />
            <Route path="liste/:id/aggiungi" element={online('listAdd', <AddToListPage />)} />
            <Route path="liste/:id/luoghi/:placeId" element={online('listPlace', <ListPlacePage />)} />
            <Route path="liste/:id/luoghi/:placeId/modifica" element={online('listPlaceEdit', <EditListPlacePage />)} />
            <Route path="traguardi" element={online('achievements', <AchievementsPage />)} />
            <Route path="profilo" element={online('profile', <ProfilePage />)} />
            <Route path="impostazioni" element={<SettingsPage />} />
            <Route path="impostazioni/aspetto" element={<AppearancePage />} />
            <Route path="impostazioni/sicurezza/:section?" element={online('security', <SecurityPage />)} />
            <Route path="impostazioni/categorie" element={online('myCategories', <MyCategoriesPage />)} />
            <Route
              path="impostazioni/categorie-comuni"
              element={online('commonCategories', <CommonCategoriesPage />)}
            />
            <Route path="impostazioni/amministrazione" element={online('adminSummary', <AdminSummaryPage />)} />
            <Route path="impostazioni/amministrazione/utenti" element={online('adminUsers', <AdminUsersPage />)} />
            <Route path="impostazioni/amministrazione/utenti/:id" element={online('adminUser', <AdminUserPage />)} />
            <Route path="impostazioni/amministrazione/registro" element={online('adminAudit', <AdminAuditPage />)} />
            <Route path="impostazioni/amministrazione/mappe" element={online('adminMaps', <AdminMapsPage />)} />
            <Route path="impostazioni/amministrazione/email" element={online('adminEmail', <AdminEmailPage />)} />
            <Route path="impostazioni/amministrazione/backup" element={online('adminBackup', <AdminBackupPage />)} />
            <Route
              path="impostazioni/amministrazione/aggiornamenti"
              element={online('adminUpdates', <AdminUpdatesPage />)}
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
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
