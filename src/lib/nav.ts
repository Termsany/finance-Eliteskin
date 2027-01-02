/** The app's pages, in menu order. The accounts sections are tabs of the home page (/?tab=…). */
export type NavItem = { href: string; label: string; icon: string; tab?: string; group: "primary" | "more"; section?: string; mobile?: boolean };

export const NAV: NavItem[] = [
  // ── نظرة عامة ──
  // the first page that opens (owner's request, 2 Jan 2027)
  { href: "/", tab: "status", label: "Status", icon: "coverage", group: "primary", section: "نظرة عامة", mobile: true },
  { href: "/?tab=summary", tab: "summary", label: "الملخص", icon: "dashboard", group: "primary", section: "نظرة عامة", mobile: true },
  // ── التحصيل والمبيعات ──
  { href: "/?tab=clients", tab: "clients", label: "العملاء والتحصيل", icon: "doctors", group: "primary", section: "التحصيل والمبيعات", mobile: true },
  { href: "/?tab=samples", tab: "samples", label: "العينات والدعاية", icon: "samples", group: "primary", section: "التحصيل والمبيعات" },
  { href: "/?tab=deals", tab: "deals", label: "اتفاقيات العيادات", icon: "signature", group: "primary", section: "التحصيل والمبيعات" },
  { href: "/?tab=commissions", tab: "commissions", label: "العمولات", icon: "coverage", group: "primary", section: "التحصيل والمبيعات" },
  // ── الموردين ──
  { href: "/?tab=suppliers", tab: "suppliers", label: "الموردون", icon: "send", group: "primary", section: "الموردون" },
  // ── الحسابات ──
  { href: "/?tab=expenses", tab: "expenses", label: "المصروفات", icon: "wallet", group: "primary", section: "الحسابات", mobile: true },
  { href: "/?tab=pnl", tab: "pnl", label: "الأرباح والسيولة", icon: "reports", group: "primary", section: "الحسابات" },
  { href: "/?tab=statements", tab: "statements", label: "القوائم المالية", icon: "file", group: "primary", section: "الحسابات" },
  { href: "/?tab=payroll", tab: "payroll", label: "الرواتب", icon: "reps", group: "primary", section: "الحسابات" },
  // ── المزيد ──
  { href: "/?tab=vat", tab: "vat", label: "الضريبة", icon: "file", group: "more" },
  { href: "/?tab=products", tab: "products", label: "المنتجات والأسعار", icon: "products", group: "more" },
  { href: "/?tab=audit", tab: "audit", label: "مراجعة الحسابات", icon: "check", group: "more" },
  { href: "/settings", label: "الإعدادات", icon: "pen", group: "more" },
];

/** The menu entry that is active for a path + ?tab= (old tab names map to their new place). */
const ALIAS: Record<string, string> = { collections: "clients", offsets: "suppliers", cash: "pnl", ar: "clients", ap: "suppliers", pricing: "products", advisor: "summary", sales: "clients" };
export function activeHref(path: string, tab: string | null) {
  if (path.startsWith("/settings")) return "/settings";
  const t = ALIAS[tab || ""] || tab || "status";
  return NAV.find(n => n.tab === t)?.href || "/";
}
export const tabLabel = (tab: string) => NAV.find(n => n.tab === (ALIAS[tab] || tab))?.label || "Status";
