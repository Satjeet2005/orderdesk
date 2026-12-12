// Placeholder cards shown on first load. The visible shapes are hidden from screen readers;
// one sr-only line says what is happening.
export function MenuSkeleton() {
  return (
    <div aria-busy="true">
      <p className="sr-only">Loading menu</p>
      <ul aria-hidden="true" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="animate-pulse rounded-lg border border-gray-200 bg-white p-4">
            <div className="h-5 w-2/3 rounded bg-gray-200" />
            <div className="mt-3 h-4 w-full rounded bg-gray-200" />
            <div className="mt-2 h-4 w-1/3 rounded bg-gray-200" />
            <div className="mt-6 h-9 w-28 rounded bg-gray-200" />
          </li>
        ))}
      </ul>
    </div>
  );
}
