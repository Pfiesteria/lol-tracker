"use client";

import { useState } from "react";

// A DataDragon image. Shows a grey square instead when there is no URL or
// the image fails to load (e.g. an item DataDragon doesn't have).
export function GameIcon({
  src,
  alt,
  size,
  className = "",
}: {
  src: string | null;
  alt: string;
  size: number;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const style = { width: size, height: size };

  if (!src || failedSrc === src) {
    return (
      <span
        role="img"
        aria-label={alt}
        title={alt}
        style={style}
        className={`inline-block shrink-0 rounded bg-neutral-300/60 ${className}`}
      />
    );
  }

  return (
    // DataDragon serves small, already-sized images; next/image would only
    // add a round trip through the Next.js server.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      title={alt}
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailedSrc(src)}
      style={style}
      className={`inline-block shrink-0 rounded ${className}`}
    />
  );
}
