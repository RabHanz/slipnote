"use client";

import { useEffect } from "react";

export interface PlayingReel {
  url: string;
  postUrl: string | null;
}

/** A reel playing over the page. Closes on Escape, the Close button, or a click outside it. */
export function ReelLightbox({ reel, onClose }: { reel: PlayingReel; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="relative flex max-w-full flex-col items-end gap-2" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center gap-4 text-sm">
          {reel.postUrl && (
            <a href={reel.postUrl} target="_blank" rel="noreferrer" className="text-zinc-300 hover:text-white">
              Open on Instagram
            </a>
          )}
          <button type="button" onClick={onClose} className="text-zinc-300 hover:text-white">
            Close
          </button>
        </div>
        <video src={reel.url} controls autoPlay loop playsInline className="max-h-[80vh] max-w-full rounded-lg" />
      </div>
    </div>
  );
}
