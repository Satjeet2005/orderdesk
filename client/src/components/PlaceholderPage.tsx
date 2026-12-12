// Stand-in until the real page is built in a later slice.
export function PlaceholderPage({ title }: { title: string }) {
  return (
    <section>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-gray-600">This page is coming soon.</p>
    </section>
  );
}
