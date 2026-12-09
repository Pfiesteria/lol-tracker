import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">Not found</h1>
      <p className="text-sm text-neutral-600">
        There&apos;s no player or match at this address.
      </p>
      <Link
        href="/"
        className="rounded-md border bg-blue-500 px-4 py-2 text-sm"
      >
        Return to Home
      </Link>
    </main>
  );
}
