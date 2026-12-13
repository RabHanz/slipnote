"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SlipnoteMark, SlipnoteWordmark } from "@/components/brand-mark";
import {
  accountPages,
  isActive,
  sectionFor,
  sections,
  titleFor,
} from "@/components/app-nav";

interface DashboardShellProps {
  children: React.ReactNode;
  workspaceName: string;
  instagramUsername: string | null;
  instagramAccountCount: number;
}

/**
 * The app frame: a masthead with the five sections across the top on
 * desktop, a tab bar at the thumb on phones, and Settings and Diagnostics
 * tucked into the account menu.
 */
export default function DashboardShell({
  children,
  workspaceName,
  instagramUsername,
  instagramAccountCount,
}: DashboardShellProps) {
  const pathname = usePathname();
  const section = sectionFor(pathname);
  const title = titleFor(pathname);
  const subPages = section && section.pages.length > 1 ? section.pages : [];
  const handle =
    instagramAccountCount > 1
      ? `${instagramAccountCount} accounts`
      : instagramUsername
        ? `@${instagramUsername}`
        : null;

  return (
    // h-dvh, not h-screen: on mobile browsers the URL bar eats into 100vh, which
    // would push the composer and pagination controls below the fold.
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <header
        className="shrink-0 border-b-2 border-foreground bg-background"
        // Installed to the home screen the app starts at the very top of the
        // display; the inset is 0 in a browser tab and on desktop.
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="flex h-14 items-center gap-6 px-4 lg:h-16 lg:px-10">
          <Link
            href="/dashboard"
            aria-label="Slipnote, today"
            className="shrink-0"
          >
            <span className="hidden lg:inline">
              <SlipnoteWordmark size="text-[1.75rem]" />
            </span>
            <SlipnoteMark className="h-6 w-6 lg:hidden" />
          </Link>
          <h1 className="min-w-0 flex-1 truncate text-2xl lg:hidden">
            {title}
          </h1>

          <nav
            aria-label="Sections"
            className="hidden flex-1 items-center justify-center gap-8 lg:flex"
          >
            {sections.map((s) => {
              const on = section?.href === s.href;
              return (
                <Link
                  key={s.href}
                  href={s.href}
                  aria-current={on ? "page" : undefined}
                  className={`font-display text-[1.375rem] leading-none pb-1 border-b-2 ${
                    on
                      ? "border-accent text-foreground"
                      : "border-transparent text-muted hover:text-foreground"
                  }`}
                >
                  {s.label}
                </Link>
              );
            })}
          </nav>

          <AccountMenu workspaceName={workspaceName} handle={handle} />
        </div>
      </header>

      {/* overflow-x-hidden: vertical scrolling otherwise lets a wide child
          drag the whole page sideways on a phone. */}
      <main className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto max-w-7xl px-4 pb-28 lg:px-10 lg:pb-10">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-foreground/80 py-3 lg:py-4">
            <div className="hidden items-baseline gap-4 lg:flex">
              <h1 className="text-4xl leading-none">{title}</h1>
              <Today />
            </div>
            <span className="lg:hidden">
              <Today />
            </span>
            {subPages.length > 0 && (
              <nav
                aria-label={`${section?.label} pages`}
                className="flex gap-1"
              >
                {subPages.map((p) => {
                  const on = isActive(pathname, p.href);
                  return (
                    <Link
                      key={p.href}
                      href={p.href}
                      aria-current={on ? "page" : undefined}
                      className={`rounded-full border px-3 py-1 text-sm ${
                        on
                          ? "border-foreground bg-foreground text-background"
                          : "border-border text-muted hover:text-foreground"
                      }`}
                    >
                      {p.label}
                    </Link>
                  );
                })}
              </nav>
            )}
          </div>
          <div className="pt-5 sm:pt-7">{children}</div>
        </div>
      </main>

      {/* Phones: the five sections at the thumb, the way native apps do it. */}
      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t-2 border-foreground bg-background lg:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {sections.map((s) => {
          const on = section?.href === s.href;
          return (
            <Link
              key={s.href}
              href={s.href}
              aria-current={on ? "page" : undefined}
              className={`flex h-14 flex-col items-center justify-center gap-1 text-[0.7rem] font-medium ${
                on ? "text-foreground" : "text-muted"
              }`}
            >
              <span
                className={`h-1 w-6 rounded-full ${on ? "bg-accent" : "bg-transparent"}`}
              />
              {s.short}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function Today() {
  // The server and the browser may format the date differently (locale, time
  // zone); the browser's version wins without a hydration error.
  return (
    <span className="label-mono" suppressHydrationWarning>
      {new Date().toLocaleDateString(undefined, {
        weekday: "long",
        day: "numeric",
        month: "long",
      })}
    </span>
  );
}

function AccountMenu({
  workspaceName,
  handle,
}: {
  workspaceName: string;
  handle: string | null;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative flex shrink-0 items-center gap-3">
      {!handle && (
        <a
          href="/api/instagram/connect"
          className="whitespace-nowrap rounded bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover"
        >
          <span className="sm:hidden">Connect</span>
          <span className="hidden sm:inline">Connect Instagram</span>
        </a>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-sm text-foreground hover:border-border-hover"
      >
        <span className="max-w-[9rem] truncate">{handle ?? workspaceName}</span>
        <span aria-hidden="true" className="text-muted">
          ▾
        </span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-56 border border-foreground bg-surface py-2 shadow-[4px_4px_0_var(--color-foreground)]"
        >
          <p className="px-4 pb-2 text-sm text-foreground">{workspaceName}</p>
          {accountPages.map((p) => (
            <Link
              key={p.href}
              role="menuitem"
              href={p.href}
              onClick={() => setOpen(false)}
              className="block px-4 py-2 text-sm text-muted hover:bg-surface-hover hover:text-foreground"
            >
              {p.label}
            </Link>
          ))}
          <Link
            role="menuitem"
            href="/api/auth/signout"
            prefetch={false}
            className="block border-t border-border px-4 py-2 text-sm text-muted hover:bg-surface-hover hover:text-foreground"
          >
            Sign out
          </Link>
        </div>
      )}
    </div>
  );
}
