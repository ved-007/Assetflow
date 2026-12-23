"use client";

import { useState, type KeyboardEvent } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { weekdays, type Report, type TrendPoint } from "./model";

export function ReportChart({ chart, unit, percentage }: { chart: Report["chart"]; unit: string; percentage: boolean }) {
  return <div className="chart-body">
    <ResponsiveContainer width="100%" height={260} minWidth={0}>
      <BarChart accessibilityLayer data={chart.slice(0,12)} margin={{ top: 10, right: 18, left: 2, bottom: 10 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey="name" stroke="var(--secondary)" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
        <YAxis domain={percentage ? [0,100] : [0,"auto"]} stroke="var(--secondary)" tick={{ fontSize: 11 }} width={44} />
        <Tooltip labelStyle={{ color: "var(--text)" }} contentStyle={{ background: "var(--surface)", borderColor: "var(--line)" }}
          formatter={(value) => [value,unit]} cursor={{ fill: "var(--canvas)" }} />
        <Bar dataKey="value" name={unit} fill="var(--action)" radius={[4,4,0,0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  </div>;
}

export function UtilizationTrendChart({ trend }: { trend: TrendPoint[] }) {
  return <div className="chart-body">
    <ResponsiveContainer width="100%" height={260} minWidth={0}>
      <LineChart accessibilityLayer data={trend} margin={{ top: 10, right: 18, left: 2, bottom: 10 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey="label" stroke="var(--secondary)" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
        <YAxis domain={[0,100]} stroke="var(--secondary)" tick={{ fontSize: 11 }} width={44} unit="%" />
        <Tooltip labelStyle={{ color: "var(--text)" }} contentStyle={{ background: "var(--surface)", borderColor: "var(--line)" }}
          formatter={(value, name) => [value === null || value === undefined ? "N/A" : `${value}%`, name]} />
        <Legend />
        <Line type="monotone" dataKey="sharedPct" name="Shared resource" stroke="var(--action)" strokeWidth={2}
          dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />
        <Line type="monotone" dataKey="custodyPct" name="Custody proxy" stroke="var(--focus)" strokeWidth={2}
          dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>;
}

export function BookingHeatmap({ rows }: { rows: Report["rows"] }) {
  const [cell, setCell] = useState(0);
  const values = rows.map((row) => Number(row[2]));
  const maximum = Math.max(...values,1);
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const delta: Record<string,number> = { ArrowRight: 1,ArrowLeft: -1,ArrowUp: -24,ArrowDown: 24 };
    if (delta[event.key] === undefined) return;
    event.preventDefault();
    const next = Math.min(167,Math.max(0,index + delta[event.key]));
    event.currentTarget.closest("table")?.querySelector<HTMLButtonElement>(`button[data-cell="${next}"]`)?.focus();
  }
  return <>
    <div className="heatmap-scroll"><table className="heatmap">
      <caption className="sr-only">Booked minutes by weekday and hour. Use arrow keys to explore.</caption>
      <thead><tr><th scope="col">Day</th>{Array.from({ length: 24 }, (_,hour) =>
        <th scope="col" key={hour}>{String(hour).padStart(2,"0")}</th>)}</tr></thead>
      <tbody>{weekdays.map((day, index) => <tr key={day}><th scope="row">{day}</th>
        {values.slice(index * 24,index * 24 + 24).map((value,hour) => {
          const position = index * 24 + hour;
          const title = `${day} ${String(hour).padStart(2,"0")}:00, ${value} booked minutes`;
          return <td key={hour}><button type="button" data-cell={position} tabIndex={cell === position ? 0 : -1} aria-label={title} title={title}
            onFocus={() => setCell(position)} onMouseEnter={() => setCell(position)} onClick={() => setCell(position)}
            onKeyDown={(event) => move(event,position)}
            style={{ background: value ? `color-mix(in srgb, var(--action) ${25 + 75 * value / maximum}%, var(--surface))` : "var(--canvas)" }} /></td>;
        })}</tr>)}</tbody>
    </table></div>
    <p className="heatmap-value">{rows[cell]?.[0]} {rows[cell]?.[1]} · {rows[cell]?.[2]} booked minutes</p>
  </>;
}
