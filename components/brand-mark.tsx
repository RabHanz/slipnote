/**
 * Slipnote mark: a note caught mid-slip through a letterbox slot. The half
 * still outside is ink; the half already through (the DM that arrived) is
 * the accent.
 */
export function SlipnoteMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 256 256" className={className} aria-hidden="true">
      <path fill="var(--color-foreground)" d="M66 36h100a18 18 0 0 1 18 18v66H48V54a18 18 0 0 1 18-18z" />
      <path fill="var(--color-accent)" d="M72 144h136v58a18 18 0 0 1-18 18H90a18 18 0 0 1-18-18z" />
    </svg>
  );
}

export function SlipnoteWordmark({ size = "text-2xl" }: { size?: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <SlipnoteMark className="h-[1em] w-[1em] text-[1.1em]" />
      <span className={`font-display italic leading-none tracking-tight ${size}`}>Slipnote</span>
    </span>
  );
}
