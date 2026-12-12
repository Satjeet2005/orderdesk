// An error that belongs to the whole form (not one field). Inserted into the page with
// role="alert", so screen readers announce it immediately.
export function FormAlert({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-red-600 bg-red-50 p-3 text-sm text-red-900"
    >
      {message}
    </div>
  );
}
