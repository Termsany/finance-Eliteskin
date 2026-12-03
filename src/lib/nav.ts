/** The app's pages, in menu order. The accounts sections are tabs of the home page (/?tab=…). */
export type NavItem = { href: string; label: string; icon: string; tab?: string; group: "primary" | "more"; section?: string; mobile?: boolean };

export const NAV: NavItem[] = [
  // ── نظرة عامة ──
  { href: "/", tab: "summary", label: "الملخص", icon: "dashboard", group: "primary", section: "نظرة عامة", mobile: true },
  // ── التحصيل والمبيعات ──
  { href: "/?tab=collections", tab: "collections", label: "التحصيل", icon: "time", group: "primary", section: "التحصيل والمبيعات", mobile: true },
  { href: "/?tab=clients", tab: "clients", label: "العملاء", icon: "doctors", group: "primary", section: "التحصيل والمبيعات", mobile: true },
  { href: "/?tab=samples", tab: "samples", label: "العينات والدعاية", icon: "samples", group: "primary", section: "التحصيل والمبيعات" },
  { href: "/?tab=deals", tab: "deals", label: "اتفاقيات العيادات", icon: "signature", group: "primary", section: "التحصيل والمبيعات" },
  // ── الموردين ──
  { href: "/?tab=suppliers", tab: "suppliers", label: "الموردون", icon: "send", group: "primary", section: "الموردون" },
  { href: "/?tab=offsets", tab: "offsets", label: "مقاصة الموردين", icon: "repeat", group: "primary", section: "الموردون" },
  // ── الحسابات ──
  { href: "/?tab=expenses", tab: "expenses", label: "المصروفات", icon: "wallet", group: "primary", section: "الحسابات", mobile: true },
  { href: "/?tab=pnl", tab: "pnl", label: "الأرباح والخسائر", icon: "reports", group: "primary", section: "الحسابات" },
  { href: "/?tab=statements", tab: "statements", label: "القوائم المالية", icon: "file", group: "primary", section: "الحسابات" },
  { href: "/?tab=cash", tab: "cash", label: "السيولة", icon: "calendar", group: "primary", section: "الحسابات" },
  // ── المزيد ──
  { href: "/?tab=vat", tab: "vat", label: "الضريبة", icon: "file", group: "more" },
  { href: "/?tab=products", tab: "products", label: "المنتجات والأسعار", icon: "products", group: "more" },
  { href: "/?tab=audit", tab: "audit", label: "مراجعة الحسابات", icon: "check", group: "more" },
  { href: "/settings", label: "الإعدادات", icon: "pen", group: "more" },
];

/** The menu entry that is active for a path + ?tab= (old tab names map to their new place). */
const ALIAS: Record<string, string> = { ar: "clients", ap: "suppliers", pricing: "products", advisor: "summary", sales: "clients" };
export function activeHref(path: string, tab: string | null) {
  if (path.startsWith("/settings")) return "/settings";
  const t = ALIAS[tab || ""] || tab || "summary";
  return NAV.find(n => n.tab === t)?.href || "/";
}
export const tabLabel = (tab: string) => NAV.find(n => n.tab === (ALIAS[tab] || tab))?.label || "الملخص";
