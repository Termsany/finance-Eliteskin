import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { loadStatement } from "@/lib/statement-data";

/** Account statement for one Daftra customer or supplier (all time): documents, payments and the running balance. */
export async function GET(req: Request) {
  const u = await getCurrentUser(); if (!u || u.role !== "admin" || u.manager) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind") === "supplier" ? "supplier" : "client", name = (sp.get("name") || "").trim().slice(0, 300);
  if (!name) return NextResponse.json({ error: "اختار عميل أو مورد" }, { status: 400 });
  return NextResponse.json(await loadStatement(kind, name));
}
