import { Link } from 'react-router-dom';
import { APP_NAME } from '../lib/constants';

export function ForbiddenPage() {
  return (
    <section className="py-16 text-center">
      <h1 className="text-2xl font-semibold">You don’t have access to this page</h1>
      <p className="mt-2 text-gray-600">Your account type can’t open this part of {APP_NAME}.</p>
      <Link to="/" className="mt-6 inline-block text-orange-700 underline">
        Back to home
      </Link>
    </section>
  );
}
