import { useEffect } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { HostedForm } from '../features/publicForm/HostedForm';

// Public, no login: this page and everything it imports must stay free of AuthProvider, axios
// and the authenticated app (so a guest never triggers /auth/refresh, and the download stays small).
export function HostedFormPage() {
  const { formKey = '' } = useParams();
  const { search } = useLocation();

  useEffect(() => {
    document.title = 'Contact form';
    // A form link is not something to index; the business's own page is.
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.append(meta);
    return () => meta.remove();
  }, []);

  return <HostedForm formKey={formKey} search={search} />;
}
