export function PageLoading() {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-gray-600">
      <span
        aria-hidden="true"
        className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-orange-600"
      />
      <span>Loading…</span>
    </div>
  );
}
