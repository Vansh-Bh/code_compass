export function FitBadge({ score }: { score: number }) {
  return <span className="rounded bg-secondary px-2 py-0.5 font-medium"
    title="Estimated fit from your skill profile and this issue’s difficulty">Fit estimate {score}%</span>;
}
