/** Rules for a NEW password (the current one keeps working whatever its length). */
export const MIN_PASSWORD = 12;
const COMMON = /^(?:(?:password|passw0rd|qwerty\w*|admin|welcome|letmein|iloveyou|elite\s?skin|eliteskin)[\d!@#$%^&*._-]*|(\d)\1+|0?123456789\d*|9876543210?|1q2w3e4r\w*|(.)\2+)$/i;
/** The Arabic reason a new password is refused, or null. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < MIN_PASSWORD) return `يجب ألا تقل كلمة المرور الجديدة عن ${MIN_PASSWORD} حرفًا.`;
  if (COMMON.test(pw.trim()) || new Set(pw).size < 4) return "كلمة المرور هذه سهلة التخمين؛ يُرجى اختيار كلمة أخرى.";
  return null;
}
