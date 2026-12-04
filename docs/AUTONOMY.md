# How Kabinet runs itself

Kabinet is run by one owner and 15 agents (see [AGENTS.md](AGENTS.md)). The goal is that the owner's Approvals queue is empty in a normal week. This page records the research behind the rules and how each rule is applied.

## What the research says

### 1. Automate the toil, and budget for failure

Google's Site Reliability Engineering practice defines toil as manual, repetitive work that has no lasting value and grows with the service. Google caps operational work at half an engineer's time, so engineers spend the rest automating it away. When automation fails, the team writes a postmortem and fixes it like any user-facing bug.

Error budgets decide how much risk a team may take. Releases slow down as the budget is used, and stop when it runs out.

- [SRE Workbook: Eliminating Toil](https://sre.google/workbook/eliminating-toil/)
- [SRE Book: Principles](https://sre.google/sre-book/part-II-principles/)

### 2. Operations as code, and learn from every event

AWS's Well-Architected operational excellence pillar asks for two things:

- operations written as code;
- learning from every operational event, failure or success, and sharing what was learned.

Sources:

- [AWS Well-Architected: operational excellence design principles](https://docs.aws.amazon.com/wellarchitected/latest/framework/oe-design-principles.html)
- [Operational Excellence Pillar](https://docs.aws.amazon.com/wellarchitected/latest/operational-excellence-pillar/operational-excellence.html)

### 3. Human on the loop for routine work, in the loop only for high stakes

There are two ways to supervise an agent:

- **Human in the loop:** a person approves before the agent acts.
- **Human on the loop:** the agent acts, a person is told, and the person can step in.

The research makes four points about these:

- In the loop does not scale.
- A person who approves everything soon becomes a rubber stamp.
- The usual advice is risk tiers: on the loop for high-volume, reversible work with good telemetry, and in the loop for rare, irreversible, high-stakes decisions.
- On the loop only works when the person sees what agents do quickly and can reverse it.

Sources:

- [JumpCloud: HITL vs HOTL architectures](https://jumpcloud.com/it-index/human-in-the-loop-vs-human-on-the-loop-architectures)
- [TechTarget: human-in-the-loop shouldn't rubber-stamp decisions](https://www.techtarget.com/it-strategy/feature/Human-in-the-loop-shouldnt-rubber-stamp-decisions)
- [arXiv 2604.23049: decoupled human-in-the-loop for agentic workflows](https://arxiv.org/pdf/2604.23049)

### 4. Maker-checker (four eyes)

In banking, every transaction needs two parties: a maker who enters it and a checker with the right authority who verifies it. Nobody controls both steps. This is segregation of duties, and it guards against mistakes and fraud alike.

Pharmacovigilance builds quality checks into case processing in the same way. A case is checked inside the workflow, not reviewed by one person at the end.

- [Maker-checker](https://en.wikipedia.org/wiki/Maker-checker)
- [Oracle Banking: maker-checker](https://docs.oracle.com/en/industries/financial-services/banking-payments/14.7.0.0.0/obpsg/maker-checker.html)
- [EMA GVP Module VI](https://www.ema.europa.eu/en/documents/regulatory-procedural-guideline/guideline-good-pharmacovigilance-practices-gvp-module-vi-collection-management-submission-reports_en.pdf)

### 5. Agent guardrails: injection and excessive agency

The OWASP Top 10 for LLM applications ranks two risks near the top:

- **prompt injection**, including instructions hidden in tool output and documents;
- **excessive agency**, where an agent has too much functionality, too many permissions or too little oversight.

OWASP's AI agent security guidance recommends:

- the fewest tools for each task;
- authorization in the execution layer, not inside the model's context;
- a separate policy step that validates every proposed action, its arguments and its context;
- audit hooks, kill switches, and step-up confirmation for payments, privilege changes and deployments.

Sources:

- [OWASP Top 10 for LLM applications](https://owasp.org/www-project-top-10-for-large-language-model-applications/)
- [OWASP AI Agent Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html)
- [CSA: what changed in the 2026 list](https://cloudsecurityalliance.org/articles/the-owasp-top-10-for-llm-applications-2026-what-changed-and-why-it-matters)

### 6. How regulators' alerts are consumed automatically

Regulators publish their alerts in machine-readable form:

- **FDA:** recall enforcement reports through openFDA, free, refreshed weekly. Recalls are classified days to weeks after a company starts them.
- **MHRA:** the UK publishes drug and device alerts as a GOV.UK finder with a content API.
- **WHO:** Medical Product Alerts cover the most serious substandard and falsified products reported through its Global Surveillance and Monitoring System. WHO validates reports before it issues an alert.

Apps that read these feeds keep the regulator's own record as the source of truth. They match on identifiers (product codes, batch numbers), not on free text.

- [openFDA: recall data](https://open.fda.gov/about/updates/2014_08_08_openfda_provides_ready_access_to_recall_data)
- [openFDA drug enforcement queries](https://open.fda.gov/apis/drug/enforcement/example-api-queries/)
- [GOV.UK: drug and device alerts (content API)](https://www.gov.uk/api/content/drug-device-alerts)
- [WHO Global Surveillance and Monitoring System](https://www.who.int/who-global-surveillance-and-monitoring-system)

## How Kabinet applies it

### The autonomy rules now in force

1. **Nothing in daily operation waits for the owner (since 4 Dec 2026).** Two things are the owner's, and they never block anything:
   - safety rule changes;
   - legal or regulator data requests.

   Neither is ever applied automatically. Each is filed in Approvals with no email. With no answer in 14 days the safe default applies (the current rule stays; no data is shared) and the item closes itself.

   Everything else is done by agents checking each other, logged, and reversible:
   - **Production releases (FORGE, CORE checks).** A release build on main with the full phone matrix goes to internal testing. CORE then reads the GitHub run and Play's tracks itself, and the same build goes to production at 100%. For 48 hours FORGE watches crash-free households on that version. Below 99.5% (with at least 20 households), it rebuilds the last good release's code with a higher version code and releases that.
   - **Permanent bans (SHIELD, CORE checks).** Three restrictions in 30 days close invites and support messages for that account for good. CORE recounts first. A ban never touches medicines, checks, reminders or recall alerts. The appeal button stays. SHIELD and CORE review appeals: a first ban is lifted after 7 days, a second one stays.
   - **Spend over budget (PATCH, CORE checks).** Over the monthly budget, PATCH pauses the non-essential paid features (the weekly voice summary, voice-first, Ask Kabinet) until the next month. Agents over their own budget are held, except SCOUT, CORE, PROBE, LEDGER and PULSE. Recall alerts and verdicts are never touched. All of this is in the Monday report, with Undo.
   - **Support (ECHO).** ECHO answers every message itself. There is no hand-off to a person.
   - **Alerts (SCOUT and CORE).** They publish when two independent reads agree. An alert whose reads still differ after a retry is not published, with Undo.
   - **Translations (LEDGER, CORE checks).** A second, independent translation back to English must match (75% for safety text, 60% otherwise), with the same numbers and placeholders.
   - **Reported explanations, large broadcasts and a frozen Greenbook sync** are cleared every 30 minutes by the agent that owns them, with CORE's check (see `api/src/agents/queues.ts`).
2. **Maker-checker instead of the owner.** Every routine decision has a maker and an independent checker:

   | Work | Maker | Checker (independent) | Goes to the owner only when |
   | --- | --- | --- | --- |
   | Publish a NAFDAC alert | SCOUT reads the notice and extracts every field | Code checks that each product name, NAFDAC number and batch is written word for word on nafdac.gov.ng. CORE then fetches the live page again and reads it on its own | The two reads still disagree after one retry. The owner sees the exact field |
   | Restrict an account for 24 hours | SHIELD counts invites or messages | CORE recounts that one account directly, and checks SHIELD's hourly cap and health | Never: restrictions are temporary with an appeal. Permanent bans are an owner approval |
   | Every support message | ECHO picks a help article by word overlap | A second rule rejects any reply that names an amount, and requires the article's title words in the message | Never: when the checker disagrees, ECHO sends its general answer |
   | Greenbook and leaflet data | LEDGER syncs | The page-anomaly check compares each sync with the last good copy and freezes on a sudden change. Two independent reads of the site must look right before the sync resumes | Never |
   | A production release | FORGE, after every job passed | CORE reads the GitHub run and Play's tracks itself | Never |
   | A permanent ban | SHIELD counts restrictions | CORE recounts them, leaving out any lifted on appeal | Never |

3. **Evidence, not self-reported confidence.** The model's own "how sure am I" is not used to decide. SCOUT stores an evidence confidence: the share of extracted fields found word for word on the regulator's page.
4. **Match on identifiers.** An alert affects a saved pack in three ways:
   - by NAFDAC number (and batch when the alert lists batches);
   - by exact batch plus product name for batch-only alerts;
   - by product name alone, for an unregistered or falsified product with no number, and only ever amber.
5. **Least privilege and one door.** Each agent has its own tool list. The policy engine checks every action against it before running it. No agent can change permissions or use the kill switch. Outside text (alerts, tickets, issues, photos) is fenced as data and never chooses a tool.
6. **Everything is logged and reversible.** Every automatic action goes into the append-only action log with Undo where possible. Mission control's activity feed and live updates show it as it happens. The owner can undo any action from Agents or by asking PILOT.
7. **An error budget for automation.** After agents publish alerts, PROBE watches the verdict mix. A sudden jump in red or green means something went wrong. PROBE then:
   - pauses SCOUT;
   - undoes SCOUT's last day of auto-approvals;
   - tells the owner through PILOT and the Monday report.

   CORE pauses any agent with 10 failures or 15 refusals in an hour.
8. **One regular contact: HERALD's Monday report, for reading, not acting.** No agent emails the owner directly. What an agent would have said (the site was down, spend over budget, a release or rollback) goes in the report, after the agent has dealt with it.
9. **Step-up confirmation for high-impact actions.** These actions need typed text:
   - releases (the version);
   - permission changes (the agent's name);
   - bulk approvals (APPROVE <count>);
   - the kill switch (STOP AGENTS);
   - price changes (the new price);
   - revealing health data (the reason).

## What is measured

- **The queue:** pending approvals on Mission control's Home. Only the owner's two kinds should ever be there, and they close themselves after 14 days.
- **Agent outcomes:** each agent's scorecard (done, stopped, failed, needs the owner), weekly in HERALD's report.
- **Verdict mix against the last 28 days:** PROBE checks it nightly and after each auto-approval.
- **PILOT:** a fixed test set of 100 owner questions and commands (`api/test/pilot100.test.ts`), run in CI.
