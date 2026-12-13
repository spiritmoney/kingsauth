/** The KingsAuth mark: six blocks, two per stroke, on a 76 x 84 grid. */
export function Mark({ width = 18 }: { width?: number }) {
  return (
    <svg viewBox="0 0 76 84" width={width} height={Math.round((width * 84) / 76)} fill="currentColor" aria-hidden="true">
      <rect x="0" y="0" width="24" height="40" />
      <rect x="0" y="44" width="24" height="40" />
      <rect x="28" y="16" width="24" height="24" />
      <rect x="52" y="0" width="24" height="24" />
      <rect x="28" y="44" width="24" height="24" />
      <rect x="52" y="60" width="24" height="24" />
    </svg>
  );
}
