import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { recentSecurity } from "@/lib/security-log";

/** The latest sign-in and security events, for «الدخول والأمان» in the settings. */
export async function GET() {
  if (!(await getCurrentUser())) return forbidden();
  return NextResponse.json(await recentSecurity(20));
}
