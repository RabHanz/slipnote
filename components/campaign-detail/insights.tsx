/** The Insights tab of a campaign: headline numbers, then the A/B split when the DM has versions. */

import {
  abVariantRows,
  abVerdict,
  campaignMetrics,
  variantClicks,
  type CampaignAnalytics,
  type VariantRow,
} from "@/lib/campaigns/detail";

export function CampaignInsights({ analytics }: { analytics: CampaignAnalytics }) {
  const variants = abVariantRows(analytics);
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {campaignMetrics(analytics).map((metric) => (
        <div key={metric.label} className="panel rounded p-4">
          <p className="text-sm text-muted">{metric.label}</p>
          <p className="mt-1 text-2xl font-semibold text-foreground">{metric.value}</p>
        </div>
      ))}
      {variants && <AbVariants rows={variants} verdict={abVerdict(analytics)} />}
    </div>
  );
}

function AbVariants({ rows, verdict }: { rows: VariantRow[]; verdict: string }) {
  return (
    <div className="panel col-span-full rounded p-4" data-testid="ab-variants">
      <p className="text-sm text-muted">A/B versions of the DM</p>
      <div className="mt-2 flex flex-wrap gap-4 text-sm">
        {rows.map((row) => (
          <span key={row.variant}>
            {row.label}: <span className="font-semibold text-foreground">{row.sent}</span> sent
            <ClickShare row={row} />
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">{verdict}</p>
    </div>
  );
}

/** ", 40% of 200 people clicked"; nothing before the version reached anyone. */
function ClickShare({ row }: { row: VariantRow }) {
  const clicks = variantClicks(row);
  if (!clicks) return null;
  return (
    <>
      , <span className="font-semibold text-foreground">{clicks.share}</span> of {clicks.people} people clicked
    </>
  );
}
