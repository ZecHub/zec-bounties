import Image from "next/image";

export function AppPreloader() {
  return (
    <main
      aria-busy="true"
      className="relative flex min-h-[100svh] w-full items-center justify-center overflow-hidden bg-background px-6 text-foreground"
    >
      <p className="sr-only" role="status">
        Loading ZEC Bounties
      </p>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-1/4 right-1/4 h-40 w-40 rounded-full bg-amber-400/10 blur-3xl"
      />

      <div className="relative flex w-full max-w-sm flex-col items-center text-center">
        <div className="relative mb-7 flex h-28 w-28 items-center justify-center">
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-primary/15"
          />
          <div
            aria-hidden="true"
            className="absolute inset-2 rounded-full border-2 border-primary/15 border-t-primary/80 motion-safe:animate-spin motion-reduce:animate-none"
          />
          <div className="relative flex h-[4.25rem] w-[4.25rem] items-center justify-center rounded-2xl border border-border/80 bg-card shadow-lg shadow-primary/10">
            <Image
              src="/ZecHubBlue.png"
              alt=""
              width={48}
              height={48}
              priority
              className="h-12 w-12 object-contain"
            />
          </div>
          <span
            aria-hidden="true"
            className="absolute right-2 top-4 h-2.5 w-2.5 rounded-full border-2 border-background bg-amber-400"
          />
        </div>

        <p className="text-2xl font-semibold tracking-tight">
          ZEC <span className="text-primary">Bounties</span>
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          A better way to build the Zcash ecosystem.
        </p>

        <div
          aria-hidden="true"
          className="app-preloader-track mt-8 h-1 w-44 overflow-hidden rounded-full bg-muted"
        >
          <div className="app-preloader-progress h-full rounded-full bg-primary" />
        </div>
        <p className="mt-3 text-xs font-medium text-muted-foreground">
          Getting things ready
        </p>

        <p className="mt-12 text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground/70">
          Privacy-first <span className="px-1.5 text-primary/70">|</span>{" "}
          Community-powered
        </p>
      </div>
    </main>
  );
}
