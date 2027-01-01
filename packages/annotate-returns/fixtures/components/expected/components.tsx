'use client';

import type { JSX } from "react";

/**
 * Render a status badge.
 *
 * @returns {JSX.Element}
 */
export function StatusBadge(): JSX.Element {
  return <span>Active</span>;
}

/**
 * Render a panel containing the status badge.
 *
 * @returns {JSX.Element}
 */
export function StatusPanel(): JSX.Element {
  return (
    <div>
      <StatusBadge />
    </div>
  );
}
