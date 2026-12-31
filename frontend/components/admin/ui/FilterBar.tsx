"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TableQuery } from "@/lib/admin/tableQuery";
import { buttonClass, selectClass } from ".";

export type FilterField = { key: string; label: string; options?: { value: string; label: string }[]; date?: boolean; text?: boolean };

/** Search box (350 ms debounce) plus selects and dates. Only edits the URL state. */
export default function FilterBar({ query, fields, searchLabel, update, reset, children }: {
  query: TableQuery; fields: FilterField[]; searchLabel?: string;
  update: (patch: Partial<TableQuery>) => void; reset: () => void; children?: ReactNode;
}) {
  const [text, setText] = useState(query.q);
  const [open, setOpen] = useState(false);
  const active = Object.keys(query.filters).length;

  const save = useRef(update);
  save.current = update; // a new function every render must not restart the debounce
  useEffect(() => setText(query.q), [query.q]); // back button, Reset
  useEffect(() => {
    if (text.trim() === query.q) return;
    const timer = setTimeout(() => save.current({ q: text.trim() }), 350);
    return () => clearTimeout(timer);
  }, [text, query.q]);

  const set = (key: string, value: string) => {
    const filters = { ...query.filters };
    if (value) filters[key] = value;
    else delete filters[key];
    update({ filters });
  };

  return (
    <div className="mb-4 flex flex-wrap items-end gap-2">
      {searchLabel && (
        <input type="search" aria-label={searchLabel} placeholder={searchLabel} maxLength={100} value={text} onChange={(e) => setText(e.target.value)} className={`${selectClass} sm:min-w-64`} />
      )}
      <button type="button" className={`${buttonClass} sm:hidden`} aria-expanded={open} onClick={() => setOpen(!open)}>Filters{active ? ` (${active})` : ""}</button>
      <div className={`${open ? "flex" : "hidden"} w-full flex-col gap-2 sm:flex sm:w-auto sm:flex-row sm:flex-wrap sm:items-end`}>
        {fields.map((field) => (
          <label key={field.key} className="flex flex-col gap-1 text-xs text-white/50">
            {field.label}
            {field.date ? (
              <input type="date" className={selectClass} value={query.filters[field.key] ?? ""} onChange={(e) => set(field.key, e.target.value)} />
            ) : field.text ? (
              // applied on Enter or when the box loses focus; the key re-reads the URL after Reset or Back
              <input key={query.filters[field.key] ?? ""} defaultValue={query.filters[field.key] ?? ""} maxLength={40} className={`${selectClass} sm:w-32`}
                onBlur={(e) => e.target.value.trim() !== (query.filters[field.key] ?? "") && set(field.key, e.target.value.trim())}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
            ) : (
              <select className={selectClass} value={query.filters[field.key] ?? ""} onChange={(e) => set(field.key, e.target.value)}>
                <option value="">All</option>
                {field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            )}
          </label>
        ))}
      </div>
      {(active > 0 || query.q) && <button type="button" className={buttonClass} onClick={() => { setText(""); reset(); }}>Reset</button>}
      {children && <div className="ml-auto">{children}</div>}
    </div>
  );
}
