"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * A link that loads its target page the moment the reader shows intent —
 * pointer over it, keyboard focus, or a finger down — so the click itself has
 * nothing left to wait for. Until then it prefetches nothing, which keeps long
 * lists from requesting every row's page.
 *
 * `onIntent` runs at the same moment; use it to warm the data the page reads.
 */
export function IntentLink({
  onIntent,
  onPointerEnter,
  onFocus,
  onTouchStart,
  ...props
}: Omit<ComponentProps<typeof Link>, "prefetch"> & { onIntent?: () => void }) {
  const [intent, setIntent] = useState(false);
  const signal = () => {
    setIntent(true);
    onIntent?.();
  };
  return (
    <Link
      {...props}
      prefetch={intent}
      onPointerEnter={(event) => {
        signal();
        onPointerEnter?.(event);
      }}
      onFocus={(event) => {
        signal();
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        signal();
        onTouchStart?.(event);
      }}
    />
  );
}
