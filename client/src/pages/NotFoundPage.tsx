import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <section className="py-16 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-gray-600">We couldn’t find the page you were looking for.</p>
      <Link to="/" className="mt-6 inline-block text-orange-700 underline">
        Back to home
      </Link>
    </section>
  );
}
