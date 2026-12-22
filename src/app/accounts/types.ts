import type { computeFinance } from "@/lib/finance";

export type FinData = Omit<ReturnType<typeof computeFinance>, "profit_lines"> & {
  real_profit?: import("@/lib/profitability").RealProfit | null;
  prev?: import("@/lib/fin-ai").PrevKpi; link?: null; books?: import("@/lib/ledger-data").BooksView | null;
  docs?: { total: number; before_start: number; in_period: number; returns?: { docs: number; lines: number; refunded: number } };
  offsets?: { open: number; bySupplier: Record<string, number> };
  sync: { started_at: string | null; finished_at: string | null; ok: boolean | null; message: string; invoices?: number; skipped?: number; running: boolean }; today: string;
};
