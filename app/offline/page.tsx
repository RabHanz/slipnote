import type { Metadata } from "next";
import Link from "next/link";
import { SlipnoteMark } from "@/components/brand-mark";

export const metadata: Metadata = { title: "Offline · Slipnote" };
export const dynamic = "force-static";

/**
 * Shown by the service worker when a page can't load. Pages are never stored
 * on the device (they hold private data), so this says plainly what still works.
 */
export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-12">
      <SlipnoteMark className="h-10 w-10" />
      <h1 className="font-display text-4xl leading-tight">You&apos;re offline</h1>
      <div className="space-y-3 text-sm">
        <p>
          <span className="font-semibold">Still working:</span>{" "}your keywords run on Slipnote&apos;s server, not on this
          device. Comments are still answered and DMs still go out.
        </p>
        <p>
          <span className="font-semibold">Not working until you&apos;re back:</span>{" "}seeing new leads and logs, changing a
          keyword, and confirming anything an agent is waiting on. Nothing is saved on this device, so there&apos;s nothing
          stale to act on by mistake.
        </p>
      </div>
      <Link href="/overview" className="self-start rounded bg-foreground px-5 py-3 text-sm font-semibold text-background">
        Try again
      </Link>
    </main>
  );
}
