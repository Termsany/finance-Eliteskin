"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, recall, remember } from "@/lib/send-json";
import { useToast } from "@/components/Toast";

/**
 * A screen's data from one of the app's routes. Only the answer to the last question is shown: when the period or the month
 * changes, a slower answer to the one before is dropped, and data of another address is never shown under this one.
 * `d` is null until it is loaded; `err` says why it was not (show it with `LoadFailed`). A refresh that fails keeps what is
 * on screen and says so. `keep`: leave the previous data up, with `loading` true, until the new one comes.
 */
export function useLoad<T>(url: string | null, keep = false) {
  const toast = useToast();
  const [s, setS] = useState<{ url: string | null; d: T | null }>({ url: null, d: null });
  const [err, setErr] = useState(""), [loading, setLoading] = useState(true);
  const turn = useRef(0), shown = useRef<string | null>(null);
  const put = useCallback((u: string | null, d: T | null) => { shown.current = d ? u : null; setS({ url: u, d }); }, []);
  const load = useCallback(async () => {
    if (!url) return null;
    const mine = ++turn.current;
    setLoading(true);
    // opened before, and nothing was saved since: show that answer now and read again behind it (a refresh that fails says so)
    if (shown.current !== url) { const was = recall<T>(url); if (was) put(url, was); }
    const r = await getJson<T>(url);
    if (mine !== turn.current) return null;
    setLoading(false);
    if (r.ok) { setErr(""); remember(url, r.data); put(url, r.data); return r.data; }
    if (shown.current === url) toast(r.error, "error"); else { setErr(r.error); put(url, null); }
    return null;
  }, [url, toast, put]);
  useEffect(() => { setErr(""); void load(); }, [load]);
  // what a save answered with replaces the data, and any read still on its way
  const setD = useCallback((d: T) => { turn.current++; setLoading(false); setErr(""); if (url) remember(url, d); put(url, d); }, [url, put]);
  return { d: keep || s.url === url ? s.d : null, err, loading, load, setD };
}

/** Shown in place of a screen that could not be loaded. */
export function LoadFailed({ error, retry }: { error: string; retry: () => void }) {
  return <div role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">{error} <button type="button" onClick={retry} className="font-bold underline">إعادة المحاولة</button></div>;
}
