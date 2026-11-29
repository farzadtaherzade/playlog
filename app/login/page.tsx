export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-3xl font-semibold tracking-tight">Playlog</h1>
      <form action="/api/login" method="post" className="flex flex-col gap-3">
        <input
          type="password"
          name="password"
          placeholder="Password"
          autoFocus
          className="rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-neutral-100 outline-none focus:border-neutral-400"
        />
        <button className="rounded bg-neutral-100 px-3 py-2 font-medium text-neutral-900">Sign in</button>
      </form>
      {error ? <p className="text-sm text-red-400">Wrong password.</p> : null}
    </main>
  );
}
