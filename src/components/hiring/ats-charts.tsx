"use client";

// Loaded with next/dynamic from the ATS outcomes components, so Recharts stays out of the shared Hiring chunk.
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, Scatter, ScatterChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";

const one = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat("en", { maximumFractionDigits: 1, signDisplay: "exceptZero" });

export type Dot = { id: string; name: string; x: number; y: number; group: "pass" | "fail" | "none"; selected?: boolean };

const scatterConfig = {
  pass: { label: "Pass", color: "var(--ats-pass)" },
  fail: { label: "Fail", color: "var(--ats-fail)" },
  none: { label: "No verdict", color: "var(--ats-none)" },
} satisfies ChartConfig;

/** shadcn chart catalogue: a Recharts scatter in ChartContainer, with the saved cutoff as a dashed reference line. */
export function ScoreScatter({ dots, cutoff, xLabel, yLabel, decision = false, className }: {
  dots: Dot[]; cutoff: number; xLabel: string; yLabel: string; decision?: boolean; className?: string;
}) {
  const yTick = (v: number) => decision ? (v ? "Hire" : "Reject") : String(v);
  return (
    <ChartContainer config={scatterConfig} className={"aspect-auto w-full " + (className ?? "")}>
      <ScatterChart accessibilityLayer margin={{ top: 12, right: 12, bottom: 22, left: 0 }}>
        <CartesianGrid strokeDasharray="2 4" />
        <XAxis type="number" dataKey="x" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickLine={false} axisLine={false} name="ATS"
          label={{ value: xLabel, position: "insideBottom", offset: -14, className: "fill-current text-[11px]" }} />
        <YAxis type="number" dataKey="y" domain={[0, 100]} ticks={decision ? [0, 100] : [0, 25, 50, 75, 100]} tickFormatter={yTick}
          tickLine={false} axisLine={false} width={decision ? 46 : 30} name={yLabel} />
        <ReferenceLine x={cutoff} stroke="var(--ats-cut)" strokeDasharray="5 4" strokeWidth={1.5} />
        <ChartTooltip cursor={false} content={({ payload }) => {
          const d = payload?.[0]?.payload as Dot | undefined;
          return d ? <div className="rounded-md border bg-background px-2 py-1 text-xs text-foreground shadow">
            <strong>{d.name}</strong><br />ATS {one.format(d.x)} · {decision ? (d.y ? "Hired" : "Rejected") : one.format(d.y) + "%"}</div> : null;
        }} />
        {(["none", "fail", "pass"] as const).map(group =>
          <Scatter key={group} name={scatterConfig[group].label} data={dots.filter(d => d.group === group)} fill={`var(--color-${group})`}
            isAnimationActive={false} shape={(props: { cx?: number; cy?: number; payload?: Dot }) =>
              <circle cx={props.cx} cy={props.cy} r={props.payload?.selected ? 7 : 5} fill={props.payload?.selected ? "var(--ats-pick)" : `var(--color-${group})`}
                stroke="var(--ats-ground)" strokeWidth={1.5} />} />)}
      </ScatterChart>
    </ChartContainer>
  );
}

const pairConfig = {
  saved: { label: "Saved", color: "var(--ats-a)" },
  trial: { label: "Replay", color: "var(--ats-b)" },
} satisfies ChartConfig;

/** shadcn "Bar Chart - Horizontal" (multiple) with value labels: saved against replay weight for each dimension. */
export function WeightBars({ rows, className }: { rows: { name: string; saved: number; trial: number }[]; className?: string }) {
  return (
    <ChartContainer config={pairConfig} className={"aspect-auto w-full " + (className ?? "")} style={{ minHeight: rows.length * 36 + 8 }}>
      <BarChart accessibilityLayer data={rows} layout="vertical" margin={{ left: 0, right: 30, top: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid horizontal={false} />
        <YAxis dataKey="name" type="category" tickLine={false} axisLine={false} width={96} interval={0} />
        <XAxis type="number" hide domain={[0, "dataMax"]} />
        <Bar dataKey="saved" fill="var(--color-saved)" radius={3} barSize={10} minPointSize={2} isAnimationActive={false}>
          <LabelList dataKey="saved" position="right" className="fill-foreground" fontSize={11} />
        </Bar>
        <Bar dataKey="trial" fill="var(--color-trial)" radius={3} barSize={10} minPointSize={2} isAnimationActive={false}>
          <LabelList dataKey="trial" position="right" className="fill-foreground" fontSize={11} fontWeight={650} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

const valueConfig = { value: { label: "Value", color: "var(--ats-a)" } } satisfies ChartConfig;

/** shadcn "Bar Chart - Horizontal" with value labels. `strong` rows use the second series colour. */
export function ValueBars({ rows, max, width = 70 }: { rows: { label: string; value: number; text: string; strong?: boolean }[]; max?: number; width?: number }) {
  return (
    <ChartContainer config={valueConfig} className="aspect-auto w-full" style={{ height: rows.length * 34 + 4 }}>
      <BarChart accessibilityLayer data={rows} layout="vertical" margin={{ left: 0, right: 64, top: 0, bottom: 0 }}>
        <YAxis dataKey="label" type="category" tickLine={false} axisLine={false} width={width} interval={0} />
        <XAxis type="number" hide domain={[0, max ?? "dataMax"]} />
        <Bar dataKey="value" radius={3} barSize={16} isAnimationActive={false}>
          {rows.map(r => <Cell key={r.label} fill={r.strong ? "var(--ats-b)" : "var(--ats-a)"} />)}
          <LabelList dataKey="text" position="right" className="fill-foreground" fontSize={12} fontWeight={600} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

/** shadcn "Bar Chart - Negative" laid out horizontally: each factor's adjusted association, with zero as the axis. */
export function FactorBars({ rows, selected, onPick }: { rows: { name: string; value: number | null }[]; selected: string | null; onPick: (name: string) => void }) {
  const span = Math.max(1, ...rows.map(r => Math.abs(r.value ?? 0))) * 1.45;
  // A row with no variation keeps an invisible sliver so Recharts still draws its "no variation" label.
  const data = rows.map(r => ({ ...r, bar: r.value || 1e-9, text: r.value === null ? "no variation" : signed.format(r.value) }));
  // Each value label sits past the bar's outer end: right of a positive bar, left of a negative one.
  const label = (props: { x?: unknown; y?: unknown; width?: unknown; height?: unknown; index?: unknown }) => {
    const x = Number(props.x), w = Number(props.width), y = Number(props.y) + Number(props.height) / 2;
    const row = data[Number(props.index ?? 0)];
    const negative = row.bar < 0;
    return <text x={negative ? Math.min(x, x + w) - 5 : Math.max(x, x + w) + 5} y={y} dy="0.35em" textAnchor={negative ? "end" : "start"}
      className="fill-foreground" fontSize={11} fontWeight={600}>{row.text}</text>;
  };
  return (
    <ChartContainer config={valueConfig} className="aspect-auto w-full" style={{ height: rows.length * 30 + 4 }}>
      <BarChart accessibilityLayer data={data} layout="vertical" margin={{ left: 0, right: 8, top: 0, bottom: 0 }}>
        <YAxis dataKey="name" type="category" tickLine={false} axisLine={false} width={112} interval={0} />
        <XAxis type="number" hide domain={[-span, span]} />
        <ReferenceLine x={0} stroke="var(--ats-cut)" />
        <Bar dataKey="bar" radius={3} barSize={14} isAnimationActive={false} className="cursor-pointer" onClick={(_, index) => onPick(rows[index].name)}>
          {data.map(r => <Cell key={r.name} fill={r.name === selected ? "var(--ats-b)" : "var(--ats-a)"} />)}
          <LabelList dataKey="text" content={label} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
