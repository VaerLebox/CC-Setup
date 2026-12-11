# Overdue invoice reminders (dunning run)

A weekly run matches incoming payments to invoices, assigns each open invoice to a dunning level, remembers the level per invoice between runs, writes a text draft per level and asks a human for approval before anything is recorded. A separate sub-workflow calculates the level.

<p align="center">
  <img src="screenshot.png" width="900" alt="The dunning workflow in the n8n canvas">
</p>

## Problem

Chasing late payments is easy to forget and easy to get wrong: the wrong tone, a reminder for an invoice that was already paid, or a dunning letter that goes out one day too early.

## Technique shown

- **Schedule**: a Schedule Trigger starts the run every Monday at 08:00.
- **Payment reconciliation**: **Sample payments** (invented) are matched to invoices by the invoice number in the payment reference (**Reconcile payments**). Several partial payments add up, a difference up to `amountTolerance` counts as settled, and a payment without a known invoice becomes its own item for manual review. **Invoice or payment?** separates the two kinds.
- **Sub-workflow**: **Calculate level (sub-workflow)** calls the separate workflow "Dunning level (sub-workflow)" once per invoice. Bad data stops only its own call (Stop and Error); the error output goes to **Flag data problem**.
- **State between runs**: **Apply stored level** compares the new level with the level stored per invoice in the workflow static data. Same or lower level means "already sent" (no new draft), a higher level is an escalation.
- **Human approval**: **Build approval request** bundles all drafts, **Wait for approval (form)** pauses the run until someone answers a form (Approve or Reject) or 24 hours pass, **Route decision** continues accordingly.
- **Date logic**: exact thresholds, so day 14 is still a reminder and day 15 is the first dunning.
- **Branching and summary**: **Route by level** sends each invoice to its draft node, **Summary per level** reports counts, open amounts, approval result, payment cases, problems and the state after the run.

**Nothing is ever sent.** The drafts only contain text and the field `sent` stays `false`. Approval only records a decision.

## How it works

1. **Configuration** holds all settings in one place (see the table below).
2. **Sample invoices** creates 13 invented invoices (fictional companies, `example.com` addresses). Their due dates are derived from the reference date (or `sampleAnchorDate`), so every threshold is hit on any day. **Sample payments** creates 9 invented payments.
3. **Reconcile payments** adds payments to each invoice, computes the open amount and emits unmatched payments as separate items. **Invoice or payment?** sends invoices on and puts unmatched payments straight into **Collect results**.
4. **Calculate level (sub-workflow)** is the sub-workflow [`sub-dunning-level.json`](sub-dunning-level.json). It skips paid invoices, invoices with nothing open, invoices due today and invoices due in the future, flags bad data as an error and sets the level for everything else.
5. **Apply stored level** reads the stored level per invoice and decides: draft, already sent, or skip.
6. **Route by level** sends each invoice to its branch: **Draft reminder**, **Draft 1st dunning**, **Draft 2nd dunning**, already sent, or **Skip (paid, nothing open or not due)**. **Flag data problem** adds a hint for a manual check.
7. **Collect drafts** merges the three draft branches, **Build approval request** makes one overview (text from the invoices is HTML-escaped) and **Wait for approval (form)** waits.
8. **Route decision**: **Mark approved and store levels** (writes the new levels to the workflow static data), **Mark rejected** or **Mark timed out** (store nothing, so the next run drafts again).
9. **Collect results** merges all paths and **Summary per level** returns one item.

### Configuration fields

| Field                  | Meaning                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `referenceDate`        | Reference day as `YYYY-MM-DD`. Empty means today. Fix it for tests.                                                 |
| `sampleAnchorDate`     | Day from which the sample due dates are derived. Empty means `referenceDate`.                                       |
| `reminderUntilDay`     | Last overdue day that is still a reminder (default 14). Above it: 1st dunning.                                      |
| `firstDunningUntilDay` | Last overdue day that is still the 1st dunning (default 30). Above it: 2nd dunning.                                 |
| `amountTolerance`      | Open amounts up to this value (default 0.5 EUR) count as settled.                                                   |
| `priorStateJson`       | Test only: stored levels as JSON text, taken from the trigger input `priorState`. Empty means use the stored state. |

## Security note

The approval form is reachable through its URL without a login, for as long as the run waits (up to 24 hours). Anyone who can reach your n8n instance and knows the URL can answer it. Run this workflow only locally or in test mode, and secure n8n (login, network, authentication on the Wait node) before you activate it.

## Setup

The main workflow calls a second workflow, so the order matters.

![Sub-workflow Dunning level](screenshot-sub-dunning-level.png)

1. Import [`sub-dunning-level.json`](sub-dunning-level.json) into n8n first.
2. Import `workflow.json` into n8n.
3. In the main workflow, open the node **Calculate level (sub-workflow)** and select the imported sub-workflow "Dunning level (sub-workflow)" from the list in the field Workflow, then save.
4. Test run, no credentials needed:
   1. In the main workflow choose **Execute workflow**. The run goes through reconciliation and drafting and then stops at **Wait for approval (form)**, which shows as waiting.
   2. Double-click **Wait for approval (form)** and copy the form URL it shows while waiting and open it in the browser.
   3. The form lists the drafts. Choose **Approve** or **Reject**, optionally add a comment and submit. The run continues to **Summary per level**.
   4. **Approve** stores the new levels in the workflow static data. **Reject** or no answer within 24 hours stores nothing, so the next run drafts the same invoices again. Note: n8n keeps workflow static data only for production runs, not for manual test runs. To see the "already sent" behaviour in a test, pin the trigger output with `priorState` (see the next step).
   5. To fix the data for a test, pin the trigger output and add `referenceDate` (for example `2026-12-14`) and, if you like, `priorState` (for example `{"INV-1004":"reminder"}`; those invoices then show as already sent).
5. To use it for real, replace **Sample invoices** and **Sample payments** with your invoice source and a bank export (invoice fields: `invoiceNumber`, `company`, `contactEmail`, `amountTotal`, `amountPaid`, `status`, `dueDate`; payment fields: `paymentId`, `amount`, `reference`) and add a send step after the approval. Secure the approval form first (see the security note).

## Required credentials

None.

## Import

See [Setup](#setup).
