import { redirect } from "next/navigation";

/** The old printable cash plan: the cash forecast (with financing) now lives on the profit-and-cash page. */
export default function PlanReport() { redirect("/?tab=cash"); }
