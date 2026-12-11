# Overdue invoice reminders (dunning run)

A weekly run checks a list of invoices, assigns each open one to a dunning level and writes a text draft per level plus a summary.

<p align="center">
  <img src="screenshot.png" width="900" alt="The dunning workflow in the n8n canvas">
</p>

## Problem

Chasing late payments is easy to forget and easy to get wrong: the wrong tone, a reminder for an invoice that was already paid, or a dunning letter that goes out one day too early.

## Technique shown

- **Schedule**: a Schedule Trigger starts the run every Monday at 08:00.
- **Date logic**: a code node compares the due date with a reference date and counts the days overdue. Thresholds are exact, so day 14 is still a reminder and day 15 is the first dunning.
- **Branching**: a Switch node routes each invoice by level. Each level has its own text draft.
- **Summary**: a final code node reports the number of invoices and the open amount per level.
- **Safe failure**: invoices with a missing or invalid date or a negative amount do not crash the run. They go to their own branch with a hint.

**Nothing is ever sent.** The drafts only contain text and the field `sent` stays `false`.

## How it works

1. **Configuration** holds the reference date and the thresholds in one place. Leave `referenceDate` empty to use today, or enter `YYYY-MM-DD` to fix the date for tests. Defaults: 1 to 14 days overdue is a reminder, 15 to 30 days is the 1st dunning, over 30 days is the 2nd dunning.
2. **Sample invoices** creates 13 invented invoices (fictional companies, `example.com` addresses). Their due dates are derived from the reference date, so every threshold is hit on any day.
3. **Calculate level (sub-workflow)** calls the sub-workflow [`sub-dunning-level.json`](sub-dunning-level.json) for each invoice. The sub-workflow skips paid invoices, invoices with nothing open, invoices due today and invoices due in the future. It flags bad data as an error and sets the level for everything else.
4. **Route by level** sends each invoice to its branch: reminder, 1st dunning, 2nd dunning, data error or skipped.
5. Three Set nodes write subject and body of the draft. **Flag data problem** adds a hint for a manual check.
6. **Collect results** merges all branches and **Summary per level** returns one item with count and open amount per level and the list of data problems.

## Setup

The main workflow calls a second workflow, so the order matters.

![Sub-workflow Dunning level](screenshot-sub-dunning-level.png)

1. Import [`sub-dunning-level.json`](sub-dunning-level.json) into n8n first.
2. Import `workflow.json` into n8n.
3. In the main workflow, open the node **Calculate level (sub-workflow)** and select the imported sub-workflow "Dunning level (sub-workflow)" from the list in the field Workflow, then save.
4. Run the main workflow manually to see the result. No credentials are needed.
5. To use it for real, replace **Sample invoices** with your invoice source (fields: `invoiceNumber`, `company`, `contactEmail`, `amountTotal`, `amountPaid`, `status`, `dueDate`) and add a send step after the drafts, ideally with a human approval.

## Required credentials

None.

## Import

See [how to import a workflow](https://docs.n8n.io/workflows/export-import/).
