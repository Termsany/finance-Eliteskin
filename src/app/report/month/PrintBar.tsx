"use client";
import { useEffect } from "react";

/** Top bar of the printable report (hidden when printing); opens the print dialog once on load unless `auto` is false. */
export default function PrintBar({ back, auto = true, children }: { back: string; auto?: boolean; children?: React.ReactNode }) {
  useEffect(() => { if (!auto) return; const t = setTimeout(() => window.print(), 600); return () => clearTimeout(t); }, [auto]);
  return <div className="no-print" style={{ maxWidth: "210mm", margin: "0 auto 12px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
    <button type="button" onClick={() => window.print()} style={{ background: "#09233d", color: "#fff", border: 0, borderRadius: 999, padding: "9px 18px", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>اطبع / احفظ PDF</button>
    <a href={back} style={{ color: "#09233d", fontWeight: 700, fontSize: 13, padding: "9px 12px" }}>العودة إلى البرنامج</a>
    {children}
    <span style={{ color: "#5f6b7a", fontSize: 12 }}>في نافذة الطباعة اختر «حفظ كـ PDF» (Save as PDF).</span>
  </div>;
}
