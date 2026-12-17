import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { AuthProvider } from './features/auth/AuthProvider';
import { RealtimeProvider } from './features/realtime/RealtimeProvider';
import { ToastProvider } from './features/toast/ToastProvider';
import { queryClient } from './lib/queryClient';

// Everything that needs a session. Loaded lazily, so public routes (/f/*) never download it and
// never mount AuthProvider (which asks the API to restore a session).
export default function AuthenticatedApp() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <RealtimeProvider>
            <App />
          </RealtimeProvider>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
