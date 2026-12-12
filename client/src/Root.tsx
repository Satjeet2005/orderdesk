import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';

// This file is the whole entry bundle: it must NOT statically import the authenticated app or
// the hosted form. Each side is its own lazy chunk, so /f/* downloads no app code and no session
// code, and the app downloads no form code.
const HostedFormPage = lazy(() =>
  import('./pages/HostedFormPage').then((m) => ({ default: m.HostedFormPage })),
);
const AuthenticatedApp = lazy(() => import('./AuthenticatedApp'));

const Loading = () => (
  <p role="status" className="p-6 text-gray-700">
    Loading…
  </p>
);

export function Root() {
  return (
    <Routes>
      <Route
        path="/f/:formKey"
        element={
          <Suspense fallback={<Loading />}>
            <HostedFormPage />
          </Suspense>
        }
      />
      <Route
        path="*"
        element={
          <Suspense fallback={<Loading />}>
            <AuthenticatedApp />
          </Suspense>
        }
      />
    </Routes>
  );
}
