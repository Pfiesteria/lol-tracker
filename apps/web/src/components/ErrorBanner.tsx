export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose/60 bg-loss px-4 py-2.5 text-sm text-blush"
    >
      {message}
    </div>
  );
}
