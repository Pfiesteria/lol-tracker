import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="font-display text-3xl font-bold">Not found</h1>
      <p className="text-[15px] text-rose">
        There&apos;s no player or match at this address.
      </p>
      <Link
        href="/"
        className="rounded-xl bg-plum px-5 py-3 font-semibold text-white hover:bg-plum-bright hover:text-white"
      >
        Go to the home page
      </Link>
    </main>
  );
}
