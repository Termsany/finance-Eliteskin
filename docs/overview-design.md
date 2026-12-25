# «نظرة على الشركة» — the owner's overview at the top of «الملخص»

Approved by the owner on 2026-12-25. Desktop first. Nothing already on «الملخص» is removed.

**Why:** one look a day that says whether the company is ahead or behind, what drives it, and where to look next.

**Parts**
1. The headline: ahead of or behind the month's sales target by today, by how much; the product furthest ahead and the one most in need of support.
2. Eight cards, each one figure with its direction, opening its own section: sales, gross margin, expenses against the budget,
   active customers, growing products, reps on target, doctor coverage, return on samples and promotion.

**Rules**
- Last year is compared over the same days. When the sales record does not reach back to the first of those days there is no comparison, never a misleading percentage.
- The margin is compared only when the cost of at least 90% of the sales is known in both periods.
- The headline's target is «المالية»'s own month target; the products' and reps' targets come from «الميدان». When the two totals differ by more than 1%, the headline says so.
- A product or a rep is judged against its target prorated to today.
- «الميدان» unreachable: its cards say «غير متاحة الآن» and the rest of the page works.
- Coverage comes from `GET /api/shared/coverage` in «الميدان»: totals only, no doctor, clinic or rep.

**Approaches considered:** a separate page (another place to open every day); replacing the summary (loses the daily list); on top of the summary — chosen.

**Code:** `src/lib/overview.ts` (pure rules), `src/lib/overview-data.ts` (loader), `src/app/accounts/overview.tsx` (screen), fed by `loadToday`.
