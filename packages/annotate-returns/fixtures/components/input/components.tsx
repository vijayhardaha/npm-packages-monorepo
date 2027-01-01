'use client';

/**
 * Render a status badge.
 *
 * @returns {JSX.Element}
 */
export function StatusBadge() {
  return <span>Active</span>;
}

/**
 * Render a panel containing the status badge.
 *
 * @returns {JSX.Element}
 */
export function StatusPanel() {
  return (
    <div>
      <StatusBadge />
    </div>
  );
}
