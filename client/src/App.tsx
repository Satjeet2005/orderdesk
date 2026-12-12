import { Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { APP_ROUTES } from './features/app/appRoutes';
import { ProtectedRoute } from './features/auth/ProtectedRoute';
import { AppIndexRedirect } from './pages/AppIndexRedirect';
import { AppPlaceholderPage } from './pages/AppPlaceholderPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RegisterPage } from './pages/RegisterPage';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
        {/* Reachable while a temporary password is pending; everything else is not. */}
        <Route
          path="change-password"
          element={
            <ProtectedRoute allowPasswordChangePending>
              <ChangePasswordPage />
            </ProtectedRoute>
          }
        />
        <Route path="app" element={<ProtectedRoute />}>
          <Route index element={<AppIndexRedirect />} />
          {APP_ROUTES.map(({ path, title, roles, needsBusiness }) => (
            <Route
              key={path}
              path={path}
              element={
                <ProtectedRoute allowedRoles={roles}>
                  <AppPlaceholderPage title={title} needsBusiness={needsBusiness} />
                </ProtectedRoute>
              }
            />
          ))}
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
