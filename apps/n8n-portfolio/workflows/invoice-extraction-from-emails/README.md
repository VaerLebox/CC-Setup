# AI invoice extraction from e-mails

Claude reads invoices from incoming mails, fixed rules check every field, and only fully valid invoices reach the approved list.

<p align="center">
  <img src="screenshot.png" width="900" alt="The invoice extraction workflow in the n8n canvas">
</p>

## Problem

Invoices arrive as text PDFs, scans or photos. Typing the data into a table by hand is slow and error-prone, and blindly trusting an AI model with financial data is risky.

## Technique shown

A small model first decides whether a mail really contains an invoice. A stronger model then extracts fixed fields. A rule-based step (no AI) validates every field and the sum, and a separate check looks for text that tries to instruct the AI. Only fully valid invoices are added to the approved sheet; everything else goes to a review sheet with a reason code.

The workflow ships with **synthetic test data only** and refuses to send anything to the AI service otherwise. Do not use real invoices without a separate decision about data protection and access.

## How it works

1. A manual start loads a synthetic test mail with one attachment.
2. Preflight checks verify the file type, size, page count and encryption.
3. A guard stops the run unless the item is marked as synthetic test data.
4. PDFs with a text layer use the cheap text path; scans and photos are read by Claude as document or image.
5. A small Claude model (Haiku 5.5) classifies the mail as invoice or not an invoice; low confidence goes to review.
6. A stronger Claude model (Sonnet 5.5) extracts invoice number, date, issuer, recipient, net, VAT, gross and currency.
7. A code node validates required fields, formats, currency, date and net plus VAT equals gross, and flags prompt-injection patterns.
8. Valid rows are appended to the invoice sheet; all others are appended to the review sheet with a reason code.

## Setup

1. Import `workflow.json` into n8n.
2. Create an Anthropic credential and select it in the two Claude read nodes and the two Claude model nodes.
3. Create a Google Sheets credential and a spreadsheet with the tabs `Invoices` and `Review`.
4. In both Google Sheets nodes, replace the placeholder `YOUR_SHEET_ID` with the ID of your spreadsheet and select your credential.
5. Run the workflow manually with the synthetic test data.
6. Optional: build a small error handler workflow and set it as error workflow in the workflow settings, so you are notified if a step outside the AI nodes fails.

## Required credentials

- `anthropicApi`
- `googleSheetsOAuth2Api`

## Import

See [how to import a workflow](https://docs.n8n.io/workflows/export-import/).
