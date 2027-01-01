"use client";
import { useEffect, useState } from "react";

/** Light / dark switch. The choice is per device (localStorage) and applied before first paint by THEME_BOOT. */
export const THEME_BOOT = `try{var t=localStorage.getItem('es-theme');if(t==='dark')document.documentElement.dataset.theme='dark';if(localStorage.getItem('es-sb')==='c')document.documentElement.dataset.sb='c'}catch(e){}`;

export function ThemeToggle({ className = "", label = true }: { className?: string; label?: boolean }) {
  const [dark, setDark] = useState(false);
  // the home's tree has its own night button: both follow the page
  useEffect(() => { const h = document.documentElement, read = () => setDark(h.dataset.theme === "dark"), mo = new MutationObserver(read); read(); mo.observe(h, { attributes: true, attributeFilter: ["data-theme"] }); return () => mo.disconnect(); }, []);
  const flip = () => {
    const next = !dark; setDark(next);
    if (next) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("es-theme", next ? "dark" : "light"); } catch { /* private mode */ }
  };
  return <button type="button" onClick={flip} aria-pressed={dark} title={dark ? "الوضع الفاتح" : "الوضع الليلي"} className={className}>
    <span aria-hidden>{dark ? "☀" : "☾"}</span>{label && <span>{dark ? "فاتح" : "ليلي"}</span>}
  </button>;
}
