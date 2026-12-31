"use client";

import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export const RED = "#ef4444";
export const BLUE = "#38bdf8";
const SLICES = [RED, BLUE, "#fbbf24", "#4ade80", "#c084fc"];
const axis = { stroke: "#a3a3a3", fontSize: 12, tickLine: false };
const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact" }).format(n);
const tooltip = { contentStyle: { background: "#1f1f1f", border: "1px solid #404040", borderRadius: 6 }, labelStyle: { color: "#fff" }, cursor: { fill: "#ffffff10" } };

export type Series = { key: string; name: string; color: string };
type Row = Record<string, string | number>;

// Dates are printed exactly as the server sent them: parsing them would shift a day in some time zones.
export function Lines({ data, series }: { data: Row[]; series: Series[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ left: -16, right: 8 }}>
        <CartesianGrid stroke="#ffffff14" vertical={false} />
        <XAxis dataKey="date" {...axis} minTickGap={24} tickFormatter={(d: string) => d.slice(5)} />
        <YAxis {...axis} allowDecimals={false} tickFormatter={compact} />
        <Tooltip {...tooltip} />
        <Legend />
        {series.map((s) => <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={data.length < 2} isAnimationActive={false} />)}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function Bars({ data, series, format = compact }: { data: Row[]; series: Series[]; format?: (n: number) => string }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ left: -8, right: 8 }}>
        <CartesianGrid stroke="#ffffff14" vertical={false} />
        <XAxis dataKey="date" {...axis} minTickGap={24} tickFormatter={(d: string) => d.slice(5)} />
        <YAxis {...axis} allowDecimals={false} tickFormatter={format} />
        <Tooltip {...tooltip} formatter={(value) => format(Number(value))} />
        {series.length > 1 && <Legend />}
        {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} stackId="a" isAnimationActive={false} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function Ranked({ data }: { data: { name: string; views: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(120, data.length * 32)}>
      <BarChart data={data} layout="vertical" margin={{ right: 40 }}>
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="name" width={120} {...axis} interval={0} tickFormatter={(t: string) => (t.length > 16 ? `${t.slice(0, 15)}…` : t)} />
        <Tooltip {...tooltip} />
        <Bar dataKey="views" name="Views" fill={RED} isAnimationActive={false}>
          <LabelList dataKey="views" position="right" fill="#d4d4d4" fontSize={12} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function Donut({ data }: { data: { name: string; value: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" innerRadius={60} outerRadius={95} stroke="#141414" isAnimationActive={false}>
          {data.map((d, i) => <Cell key={d.name} fill={SLICES[i % SLICES.length]} />)}
        </Pie>
        <Tooltip {...tooltip} itemStyle={{ color: "#fff" }} />
        <Legend />
      </PieChart>
    </ResponsiveContainer>
  );
}
