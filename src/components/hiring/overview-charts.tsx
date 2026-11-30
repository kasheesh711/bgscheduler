"use client";

// Loaded with next/dynamic from overview-priorities.tsx, so Recharts stays out of the shared Hiring chunk.
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

const staffingConfig = {
  need: { label: "Need", color: "var(--chart-1)" },
  booked: { label: "Booked", color: "var(--chart-2)" },
} satisfies ChartConfig;

/** shadcn "Bar Chart - Horizontal" with value labels: tutor need against booked candidates, one pair per subject. */
export function StaffingChart({ rows }: { rows: { subject: string; need: number | null; booked: number }[] }) {
  return (
    <ChartContainer config={staffingConfig} className="aspect-auto w-full" style={{ height: rows.length * 40 + 48 }}>
      <BarChart accessibilityLayer data={rows} layout="vertical" margin={{ left: 0, right: 28, top: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid horizontal={false} />
        <YAxis dataKey="subject" type="category" tickLine={false} axisLine={false} width={150} interval={0} />
        <XAxis type="number" hide allowDecimals={false} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" />} />
        <ChartLegend verticalAlign="top" content={<ChartLegendContent />} />
        <Bar dataKey="need" fill="var(--color-need)" radius={3} barSize={15}>
          <LabelList dataKey="need" position="right" className="fill-foreground" fontSize={11} />
        </Bar>
        <Bar dataKey="booked" fill="var(--color-booked)" radius={3} barSize={15}>
          <LabelList dataKey="booked" position="right" className="fill-foreground" fontSize={11} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

const inviteConfig = { sent: { label: "Invitations sent", color: "var(--chart-1)" } } satisfies ChartConfig;

/** shadcn "Bar Chart - Label": pre-screen invitations sent in each of two Bangkok weeks. */
export function InviteChart({ weeks, onPick }: { weeks: { label: string; sent: number }[]; onPick: (index: number) => void }) {
  return (
    <ChartContainer config={inviteConfig} className="aspect-auto h-[190px] w-full">
      <BarChart accessibilityLayer data={weeks} margin={{ top: 24, left: 0, right: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel={false} />} />
        <Bar dataKey="sent" fill="var(--color-sent)" radius={8} maxBarSize={88} onClick={(_, index) => onPick(index)} className="cursor-pointer">
          <LabelList dataKey="sent" position="top" offset={8} className="fill-foreground" fontSize={14} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
