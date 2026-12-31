import { randomUUID } from "crypto";
import { getSetting } from "@/lib/settings";
import { updateSettingJson } from "@/lib/settings-tx";
import type { PayPromise } from "@/lib/promises";

/** The promises to pay the owner records, kept in the app's settings (Daftra is read-only). */
export const PROMISES_KEY = "collection_promises";

const valid = (v: unknown): PayPromise[] =>
  Array.isArray(v) ? v.filter((p): p is PayPromise => !!p && typeof p.id === "string" && typeof p.key === "string" && Number(p.amount) > 0 && typeof p.date === "string") : [];

/** For showing only: a damaged list shows as empty. Changes go through `updateSettingJson`, which never writes over it. */
export async function readPromises(): Promise<PayPromise[]> {
  const raw = await getSetting(PROMISES_KEY);
  try { return valid(JSON.parse(raw || "[]")); } catch { return []; }
}

export async function addPromise(p: Omit<PayPromise, "id" | "made">, today: string) {
  const row: PayPromise = { ...p, id: randomUUID(), made: today };
  // promises older than two years are dropped: they no longer count in the keep rate
  await updateSettingJson<unknown>(PROMISES_KEY, cur => [...valid(cur ?? []).filter(x => x.date >= `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`), row]);
  return row;
}

export async function deletePromise(id: string) {
  let found = false;
  await updateSettingJson<unknown>(PROMISES_KEY, cur => {
    const list = valid(cur ?? []), next = list.filter(p => p.id !== id);
    found = next.length !== list.length;
    return found ? next : undefined;
  });
  return found;
}
