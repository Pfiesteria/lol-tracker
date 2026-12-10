"use client";

import { useState, type ReactNode } from "react";

// A DataDragon image. Shows `fallback`, or a plain square, instead when
// there is no URL or the image fails to load (e.g. an item DataDragon
// doesn't have).
export function GameIcon({
  src,
  alt,
  size,
  className = "",
  fallback,
}: {
  src: string | null;
  alt: string;
  size: number;
  className?: string;
  fallback?: ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const style = { width: size, height: size };
  // Rounded squares, unless the caller shapes it (runes are round).
  const shape = className.includes("rounded-") ? "" : "rounded-md";

  if (!src || failedSrc === src) {
    if (fallback) return fallback;
    return (
      <span
        role="img"
        aria-label={alt}
        title={alt}
        style={style}
        className={`inline-block shrink-0 bg-raised ${shape} ${className}`}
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
      className={`inline-block shrink-0 ${shape} ${className}`}
    />
  );
}
