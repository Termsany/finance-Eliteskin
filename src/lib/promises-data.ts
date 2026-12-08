import { randomUUID } from "crypto";
import { getSetting, setSetting } from "@/lib/settings";
import type { PayPromise } from "@/lib/promises";

/** The promises to pay the owner records, kept in the app's settings (Daftra is read-only). */
export const PROMISES_KEY = "collection_promises";

export async function readPromises(): Promise<PayPromise[]> {
  try {
    const v = JSON.parse(await getSetting(PROMISES_KEY) || "[]");
    return Array.isArray(v) ? v.filter((p): p is PayPromise => !!p && typeof p.id === "string" && typeof p.key === "string" && Number(p.amount) > 0 && typeof p.date === "string") : [];
  } catch { return []; }
}

export async function addPromise(p: Omit<PayPromise, "id" | "made">, today: string) {
  const list = await readPromises();
  const row: PayPromise = { ...p, id: randomUUID(), made: today };
  // promises older than two years are dropped: they no longer count in the keep rate
  const keep = list.filter(x => x.date >= `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`);
  await setSetting(PROMISES_KEY, JSON.stringify([...keep, row]));
  return row;
}

export async function deletePromise(id: string) {
  const list = await readPromises(), next = list.filter(p => p.id !== id);
  if (next.length === list.length) return false;
  await setSetting(PROMISES_KEY, JSON.stringify(next));
  return true;
}
