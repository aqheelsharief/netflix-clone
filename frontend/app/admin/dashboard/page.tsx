"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Card from "@/components/admin/charts/Card";
import { Bars, BLUE, Donut, Lines, Ranked, RED } from "@/components/admin/charts/charts";
import { QuickLinks, System, Tiles } from "@/components/admin/charts/Overview";
import { NoAccess, PageHeader, buttonClass, dangerButtonClass, selectClass } from "@/components/admin/ui";
import ExportButton from "@/components/admin/ui/ExportButton";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { Skeleton } from "@/components/ui/StateViews";
import { formatDateTime, formatPaise } from "@/lib/admin/format";
import { PRESETS, rangeProblem, readRange } from "@/lib/admin/range";

type Trend = { series: { date: string; views: number; viewers: number }[] };
type Top = { items: { id: string; title: string; views: number }[] };
type TopEpisodes = { items: { id: string; label: string; series: string; views: number }[] };
type Mix = { total: number; byPlan: { plan: string; count: number }[]; byStatus: { status: string; count: number }[] };
type Revenue = { total: number; includesSimulated: boolean; series: { date: string; amount: number; count: number }[]; byPlan: { plan: string; amount: number; count: number }[] };
type Failed = { total: number; series: { date: string; count: number }[]; recent: { id: string; userId: string; planCode: string; amountPaise: number; createdAt: string }[] };
type Adds = { total: number; series: { date: string; adds: number }[] };
type Logins = { counts: { success: number; failed: number }; series: { date: string; success: number; failed: number }[]; recent: { id: string; at: string; success: boolean; deviceLabel: string; ipMasked: string }[] };

const zero = (rows: object[], ...keys: string[]) => rows.every((row) => keys.every((k) => !(row as Record<string, number>)[k]));
const ranked = (rows: { name: string; views: number }[]) => ({ head: ["Title", "Views"], rows: rows.map((r) => [r.name, r.views]) });

function Charts({ range, tick }: { range: Record<string, string>; tick: number }) {
  const shared = { range, tick };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card<Trend> {...shared} wide title="Viewing trend" metric="viewing-trend"
        empty={(d) => zero(d.series, "views")}
        chart={(d) => <Lines data={d.series} series={[{ key: "views", name: "Views", color: RED }, { key: "viewers", name: "Viewers", color: BLUE }]} />}
        table={(d) => ({ head: ["Date", "Views", "Viewers"], rows: d.series.map((r) => [r.date, r.views, r.viewers]) })} />
      <Card<Top> {...shared} title="Top movies" metric="top-movies"
        empty={(d) => !d.items.length}
        chart={(d) => <Ranked data={d.items.map((i) => ({ name: i.title, views: i.views }))} />}
        table={(d) => ranked(d.items.map((i) => ({ name: i.title, views: i.views })))} />
      <Card<Top> {...shared} title="Top series" metric="top-series"
        empty={(d) => !d.items.length}
        chart={(d) => <Ranked data={d.items.map((i) => ({ name: i.title, views: i.views }))} />}
        table={(d) => ranked(d.items.map((i) => ({ name: i.title, views: i.views })))} />
      <Card<TopEpisodes> {...shared} title="Top episodes" metric="top-episodes"
        empty={(d) => !d.items.length}
        chart={(d) => <Ranked data={d.items.map((i) => ({ name: i.label, views: i.views }))} />}
        table={(d) => ({ head: ["Episode", "Series", "Views"], rows: d.items.map((i) => [i.label, i.series, i.views]) })} />
      <Card<Mix> {...shared} title="Subscriptions now" metric="subscriptions"
        empty={(d) => !d.total}
        chart={(d) => <Donut data={d.byPlan.map((p) => ({ name: p.plan, value: p.count }))} />}
        table={(d) => ({ head: ["Plan", "Subscriptions", "Share"], rows: d.byPlan.map((p) => [p.plan, p.count, `${Math.round((p.count / d.total) * 100)}%`]) })}
        note={(d) => d.byStatus.map((s) => `${s.status.replace("_", " ")}: ${s.count}`).join(" · ")} />
      <Card<Revenue> {...shared} title="Revenue" metric="revenue"
        empty={(d) => !d.total}
        chart={(d) => <Bars data={d.series} series={[{ key: "amount", name: "Revenue", color: RED }]} format={formatPaise} />}
        table={(d) => ({ head: ["Date", "Amount", "Payments"], rows: d.series.map((r) => [r.date, formatPaise(r.amount), r.count]) })}
        note={(d) => <>{d.byPlan.map((p) => `${p.plan}: ${formatPaise(p.amount)}`).join(" · ")}{d.includesSimulated && <span className="block">Includes simulated payments.</span>}</>} />
      <Card<Failed> {...shared} title="Failed payments" metric="failed-payments"
        empty={(d) => !d.total}
        chart={(d) => <Bars data={d.series} series={[{ key: "count", name: "Failed", color: RED }]} />}
        table={(d) => ({ head: ["Date", "Failed"], rows: d.series.map((r) => [r.date, r.count]) })}
        note={(d) => (
          <ul>{d.recent.slice(0, 5).map((p) => <li key={p.id}><Link href={`/admin/users/${p.userId}`} className="underline">{formatDateTime(p.createdAt)}</Link> · {p.planCode} · {formatPaise(p.amountPaise)}</li>)}</ul>
        )} />
      <Card<Adds> {...shared} title="Watchlist additions" metric="watchlist"
        empty={(d) => !d.total}
        chart={(d) => <Lines data={d.series} series={[{ key: "adds", name: "Added", color: BLUE }]} />}
        table={(d) => ({ head: ["Date", "Added"], rows: d.series.map((r) => [r.date, r.adds]) })}
        note={(d) => `${d.total} in this range`} />
      <Card<Logins> {...shared} wide title="Login activity" metric="login-activity"
        empty={(d) => !(d.counts.success + d.counts.failed)}
        chart={(d) => <Bars data={d.series} series={[{ key: "success", name: "Success", color: BLUE }, { key: "failed", name: "Failed", color: RED }]} />}
        table={(d) => ({ head: ["Date", "Success", "Failed"], rows: d.series.map((r) => [r.date, r.success, r.failed]) })}
        note={(d) => (
          <ul>{d.recent.slice(0, 5).map((r) => <li key={r.id}>{formatDateTime(r.at)} · {r.success ? "Success" : "Failed"} · {r.deviceLabel} · {r.ipMasked}</li>)}</ul>
        )} />
    </div>
  );
}

const localDay = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in the admin's own zone

function Dashboard() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const today = localDay();
  const range = readRange(search, today);
  const [tick, setTick] = useState(0);
  const [custom, setCustom] = useState({ from: range.from ?? "", to: range.to ?? today });
  const [problem, setProblem] = useState("");
  const show = (query: Record<string, string>) => router.replace(`${pathname}?${new URLSearchParams(query)}`, { scroll: false });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-2">
        {PRESETS.map((p) => (
          <button key={p} type="button" aria-pressed={range.range === p} className={range.range === p ? dangerButtonClass : buttonClass} onClick={() => { setProblem(""); show({ range: p }); }}>{p}</button>
        ))}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          const why = rangeProblem(custom.from, custom.to, today);
          setProblem(why ?? "");
          if (!why) show(custom);
        }}>
          {(["from", "to"] as const).map((key) => (
            <label key={key} className="flex flex-col text-xs capitalize text-white/50">
              {key}
              <input type="date" max={today} className={selectClass} value={custom[key]} onChange={(e) => setCustom((c) => ({ ...c, [key]: e.target.value }))} />
            </label>
          ))}
          <button type="submit" className={buttonClass}>Apply</button>
        </form>
        <div className="ml-auto flex gap-2">
          <button type="button" className={buttonClass} onClick={() => setTick((n) => n + 1)}>Refresh</button>
          {/* views only: the server writes one row per day */}
          <ExportButton permission="exports:run" path="/admin/analytics/views/export.csv" table={{ params: range, pagination: { page: 1, limit: 1, total: 1, totalPages: 1 } }} />
        </div>
      </div>
      {problem && <p role="alert" className="mb-3 text-sm text-red-400">{problem}</p>}
      <div className="space-y-4">
        <Tiles range={range} tick={tick} />
        <Charts range={range} tick={tick} />
        <System />
        <p className="text-xs text-white/40">Numbers are cached for up to a minute.</p>
      </div>
    </>
  );
}

export default function DashboardPage() {
  const { can } = useAdminMe();
  if (!can("dashboard:read")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Dashboard" />
      {can("analytics:read") ? (
        <Suspense fallback={<Skeleton className="h-96 w-full" />}><Dashboard /></Suspense>
      ) : (
        <>
          <System />
          <QuickLinks />
        </>
      )}
    </>
  );
}
