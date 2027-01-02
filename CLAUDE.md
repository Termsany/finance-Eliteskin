# «المالية» — المتابعة المالية Elite Skin

The owner calls this app **«المالية»** (al-Maliya). The other app is **«الميدان»** (al-Midan).
When a request starts with «في المالية», the work belongs here. When it says «في الميدان», it belongs in
`Termsany/elitskincrm` (crm.eliteskinsa.com), not here. If a request names neither and it isn't obvious,
ask which app before changing anything.

- Address: finance.eliteskinsa.com · repo `Termsany/finance-Eliteskin` · deploys to the VPS on every push to
  `main` (`.github/workflows/deploy.yml` → `deploy/auto-deploy.sh`, once the deploy key is set up with
  `deploy/setup-auto-deploy.sh`); by hand: `sudo bash /opt/elite-finance-v2/deploy/update.sh`
- First page: «Status» (`/`): sales against target for the company and each product line, profit, the bank balance, what is due this month (suppliers and fixed costs, `src/lib/dues.ts`) and the year's spending budget;
  the owner's targets are kept in the app setting `status_plan`. «الملخص» is `/?tab=summary`.
- Users: the owner only (one password, changed from الإعدادات)
- Belongs here: the company's books from Daftra (read-only) — summary, customers and suppliers with
  statements, company expenses (Daftra + the app's own fixed/temporary/one-off), profit and loss, VAT,
  cash forecast, products and pricing, account audit, Excel, settings
- Also here: the staff's salary slips («الرواتب»): the wage, the month's extra earnings, deductions and reimbursements,
  approved month by month, with a printable slip per employee. Only the owner sees them; no employee signs in here.
- Does NOT belong here: anything about the reps' field work — visits, doctors, plans, team targets,
  rep expenses. Those live in «الميدان».
- This app is the only place the company's books are computed; «الميدان» keeps a Daftra copy only for its sales hub.
- Links with «الميدان» (header key `SHARED_API_KEY`): this app reads `/api/shared/field-samples`, `/api/shared/custody`, `/api/shared/targets` (rep targets for commissions) and
  `/api/shared/doctors` there (`CRM_BASE_URL`), and `/api/shared/payroll` (a month's unpaid leave, advance instalments and approved rep expenses, for the slips); «الميدان» reads nothing from here.
- Sample handovers to reps and each rep's product come from «العهدة» and the product owner in «الميدان» (copied on the
  samples sync); this app no longer records handovers. Old ones (`sample_records`) stay as history before `custody_from`.
