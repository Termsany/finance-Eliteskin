import { Suspense } from "react";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { SidebarToggle } from "@/components/SidebarNav";
import { SideMenu, MobileMenu } from "@/components/AppNav";

/** Light sidebar with the Elite Skin lockup on desktop, top bar + bottom tabs on phones. */
export function Shell({ children }: { children: React.ReactNode }) {
  return <div className="es-shell min-h-screen flex flex-col lg:flex-row" dir="rtl">
    <aside className="es-sidebar hidden lg:flex shrink-0 flex-col sticky top-0 h-screen">
      <div className="es-head flex items-center justify-between gap-2">
        <div className="es-hide"><Logo variant="lockup" tone="onLight" markSize={36} tagline="المالية" /></div>
        <div className="es-show-c"><Logo variant="mark" tone="onLight" markSize={36} /></div>
        <SidebarToggle />
      </div>
      <Suspense fallback={null}><SideMenu /></Suspense>
      <div className="es-user mt-auto rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--navy)] text-xs font-bold text-white">ES</div>
          <div className="es-hide min-w-0 flex-1"><div className="truncate text-sm font-semibold">المالك</div><div className="truncate text-[11px] text-[var(--muted)]">المتابعة المالية</div></div>
        </div>
        <div className="es-hide mt-2 flex gap-1.5">
          <ThemeToggle className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--card)] py-2 text-xs font-semibold transition hover:text-[var(--navy)]" />
          <form action="/api/auth/logout" method="post" className="flex-1"><button type="submit" className="w-full rounded-lg border border-[var(--border)] bg-[var(--card)] py-2 text-xs font-semibold transition hover:text-[var(--navy)]">تسجيل خروج</button></form>
        </div>
      </div>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col">
      <Suspense fallback={null}><MobileMenu /></Suspense>
      <main className="es-page flex-1 p-4 pb-28 sm:p-5 sm:pb-28 lg:p-8 lg:pb-8">{children}</main>
    </div>
  </div>;
}
