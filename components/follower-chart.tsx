"use client";

/**
 * The account's follower count, one point per day from the stored snapshots.
 *
 * This is the account total, so it ignores the overview's post range (the stat
 * tiles above it add up the chosen posts instead). Instagram only gives about
 * 30 days of account insights, so older days exist only if Slipnote was
 * already taking snapshots then.
 */

import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { compactNumber, signedNumber } from "@/lib/utils/numbers";

export interface FollowerChartPoint {
  /** The UTC day, YYYY-MM-DD. */
  date: string;
  followers: number;
  /** Change from the day before; null when that day wasn't recorded. */
  delta: number | null;
}

// Picked for the chart's light surface (#faf7f1), matching the muted and border
// tokens in globals.css; the line keeps at least 3:1 contrast against it.
const palette = {
  surface: "#faf7f1",
  line: "#d5431f",
  grid: "#dcd4c4",
  axisText: "#6a6458",
};
const axisTick = { fill: palette.axisText, fontSize: 12 };

/** "Dec 13". The date is a UTC day, so it is shown as one in every time zone. */
function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

const changeColor = (n: number) => (n >= 0 ? "text-success" : "text-error");

interface FollowerChartProps {
  data: FollowerChartPoint[];
  /** The live count; falls back to the latest snapshot when Instagram gave none. */
  followers: number | null;
}

export default function FollowerChart({ data, followers }: FollowerChartProps) {
  const [asTable, setAsTable] = useState(false);
  const enoughToDraw = data.length >= 2;

  return (
    <div className="panel rounded p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="label-mono !text-foreground">Followers over time</h2>
          <Summary data={data} current={followers ?? data.at(-1)?.followers ?? null} />
        </div>
        {enoughToDraw && (
          <button
            type="button"
            onClick={() => setAsTable((shown) => !shown)}
            className="rounded border border-border px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:border-border-hover hover:text-foreground"
          >
            {asTable ? "Show chart" : "Show table"}
          </button>
        )}
      </div>

      {!enoughToDraw ? (
        <StillCollecting days={data.length} />
      ) : asTable ? (
        <FollowerTable data={data} />
      ) : (
        <FollowerLine data={data} />
      )}
    </div>
  );
}

/** "12,345 now · +345 over 30 days": the net change is shown once, here, instead of on every point. */
function Summary({ data, current }: { data: FollowerChartPoint[]; current: number | null }) {
  const net = data.length >= 2 ? data[data.length - 1].followers - data[0].followers : null;
  return (
    <p className="mt-1 text-sm text-muted">
      {current === null ? "Follower count unavailable" : `${current.toLocaleString()} now`}
      {net !== null && (
        <>
          {" · "}
          <span className={changeColor(net)}>{signedNumber(net)}</span> over {data.length} days
        </>
      )}
    </p>
  );
}

function StillCollecting({ days }: { days: number }) {
  return (
    <div className="mt-6 rounded border border-border bg-surface/60 p-6 text-center">
      <p className="text-sm text-foreground">Collecting follower history</p>
      <p className="mt-1 text-sm text-muted">
        {days === 0 ? "No snapshots recorded yet." : "One day recorded so far."} A point is added
        daily — the chart appears once there are at least two.
      </p>
    </div>
  );
}

/** The same days as the chart, newest first: readable without the chart and by screen readers. */
function FollowerTable({ data }: { data: FollowerChartPoint[] }) {
  const newestFirst = [...data].reverse();
  return (
    <div className="mt-4 max-h-72 overflow-y-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-zinc-500">
            <th className="py-2 pr-4 font-medium">Date</th>
            <th className="py-2 px-3 font-medium text-right">Followers</th>
            <th className="py-2 pl-3 font-medium text-right">Change</th>
          </tr>
        </thead>
        <tbody>
          {newestFirst.map((day) => (
            <tr key={day.date} className="border-b border-border last:border-0">
              <td className="py-2 pr-4 text-foreground">{dayLabel(day.date)}</td>
              <td className="py-2 px-3 text-right text-muted">{day.followers.toLocaleString()}</td>
              <td className="py-2 pl-3 text-right text-muted">
                {day.delta === null ? "—" : signedNumber(day.delta)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FollowerLine({ data }: { data: FollowerChartPoint[] }) {
  return (
    <div className="mt-6 h-56 sm:h-64">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={palette.grid} strokeDasharray="3 3" />
          <XAxis
            dataKey="date"
            tickFormatter={dayLabel}
            tick={axisTick}
            stroke={palette.grid}
            tickLine={false}
            minTickGap={24}
          />
          <YAxis
            tickFormatter={compactNumber}
            tick={axisTick}
            stroke={palette.grid}
            tickLine={false}
            width={52}
            // A zero baseline would squash a count of thousands into a flat line; hug the data instead.
            domain={["dataMin - 5", "dataMax + 5"]}
          />
          <Tooltip content={<DayTooltip />} cursor={{ stroke: palette.grid, strokeWidth: 1 }} />
          <Line
            type="monotone"
            dataKey="followers"
            stroke={palette.line}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, fill: palette.line, stroke: palette.surface, strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Recharts fills in active and payload for the point under the pointer. */
function DayTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: FollowerChartPoint }>;
}) {
  const day = active ? payload?.[0]?.payload : undefined;
  if (!day) return null;
  return (
    <div className="rounded border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="text-muted">{dayLabel(day.date)}</p>
      <p className="mt-1 font-semibold text-foreground">{day.followers.toLocaleString()} followers</p>
      {!!day.delta && <p className={changeColor(day.delta)}>{signedNumber(day.delta)} that day</p>}
    </div>
  );
}
