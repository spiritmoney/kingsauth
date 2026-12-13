/** A monochrome bar chart in plain HTML and CSS. The summary in aria-label and the table below the chart on the Usage page carry the numbers. */
export function UsageChart({ points, unit, summary }: { points: { label: string; count: number }[]; unit: string; summary: string }) {
  const max = Math.max(1, ...points.map((p) => p.count));
  return (
    <figure className="chart">
      <div className="chart-bars" role="img" aria-label={summary}>
        {points.map((p) => (
          <span key={p.label} className="chart-bar" title={`${p.label}: ${p.count} ${unit}`} style={{ height: `${Math.max(2, Math.round((p.count / max) * 100))}%` }} />
        ))}
      </div>
      <figcaption className="chart-axis"><span>{points[0]?.label}</span><span>{points[points.length - 1]?.label}</span></figcaption>
    </figure>
  );
}
