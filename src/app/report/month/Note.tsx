"use client";
import { useState } from "react";
import { sendJson } from "@/lib/send-json";

/** The owner's note for the month: typed on screen, saved on leaving the box, printed as text. */
export default function Note({ m, initial }: { m: string; initial: string }) {
  const [text, setText] = useState(initial), [state, setState] = useState<"" | "saving" | "saved" | "error">("");
  const save = async () => {
    if (text === initial && state === "") return;
    setState("saving"); const r = await sendJson("/api/admin/finance/report-note", { m, text }); setState(r.ok ? "saved" : "error");
  };
  return <>
    <div className="no-print">
      <textarea value={text} onChange={e => { setText(e.target.value); setState(""); }} onBlur={() => void save()} rows={4} maxLength={3000}
        placeholder="اكتب هنا ما يهم الشركاء هذا الشهر: ما الذي حدث، وما المتوقع، وما القرارات المطلوبة. يُحفظ عند الخروج من المربع."
        style={{ width: "100%", border: "1px dashed #b9c4cc", borderRadius: 8, padding: "8px 10px", font: "inherit", fontSize: "10.5pt", lineHeight: 1.7, resize: "vertical" }} />
      <div style={{ fontSize: "8.5pt", color: state === "error" ? "#b42318" : "#5f6b7a", minHeight: 14 }}>{state === "saving" ? "يُحفظ…" : state === "saved" ? "✓ حُفظت الملاحظة" : state === "error" ? "تعذر الحفظ" : ""}</div>
    </div>
    <div className="print-only" style={{ whiteSpace: "pre-wrap", fontSize: "10.5pt", lineHeight: 1.8 }}>{text || "—"}</div>
  </>;
}
