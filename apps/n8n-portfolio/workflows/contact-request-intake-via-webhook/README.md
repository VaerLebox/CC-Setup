# Contact request intake via webhook

A webhook accepts contact requests as JSON, validates them, quietly sorts out spam and duplicates, and always answers with a fixed status code and a fixed text.

<p align="center">
  <img src="screenshot.png" width="900" alt="The contact request intake workflow in the n8n canvas">
</p>

## Problem

A public form endpoint receives broken input, bots and repeated submissions. Without checks, bad data travels into the next system, and error messages can reveal internals or echo the input back.

## Technique shown

The workflow shows the pieces that make a webhook safe to build on: header authentication, strict input validation, a honeypot field, a bounded duplicate check, a **Respond to Webhook** node with fixed answers, and an error branch.

- **Validation:** the body must be a JSON object with exactly the fields `name` (up to 100 characters), `email` (up to 254 characters, simple pattern without nested repetition) and `message` (up to 5000 characters). The optional field `website` is the hidden honeypot. Wrong types, empty or whitespace-only values and unknown or too many fields give `400`.
- **Spam and duplicates:** a filled honeypot or an address that was already seen (case-insensitive) gets exactly the same answer as a new request, so a bot learns nothing. The duplicate check remembers at most 1000 addresses and uses no `require`.
- **Fixed answers:** `202` with `{"status":"accepted"}`, `400` with `{"status":"error","message":"Invalid request."}` and `500` with `{"status":"error","message":"Internal error."}`. They never contain parts of the input, an n8n error text or a stack trace.
- **Input is only data:** values are never placed into code strings, expressions, HTML or shell commands. Text such as `{{ $env }}`, `${...}` or `=cmd|` stays plain text.
- **Error branch:** an unexpected error in a code node leads to the fixed `500` answer instead of the default n8n error message.

## How it works

1. **Contact request webhook** takes a `POST` request with Header Auth and answers through a Respond to Webhook node.
2. **Validate request** checks type, length, allowed fields and the e-mail pattern.
3. **Is valid?** sends invalid requests to **Respond invalid request** (`400`).
4. **Honeypot filled?** sends spam straight to **Respond accepted** (`202`).
5. **Check duplicate** compares the lower-cased address with the stored list (at most 1000 entries, oldest dropped first).
6. **Is duplicate?** ends in **Ignore duplicate** or **Hand off request**; both then answer with **Respond accepted**.
7. Errors in the code nodes lead to **Respond internal error** (`500`).

**Hand off request** is an empty placeholder. Replace it with your own step, for example a mail or a CRM entry.

## Setup

1. Import `workflow.json` into n8n.
2. Create a Header Auth credential with your own secret header value and select it in the webhook node.
3. Test with test data only, for example with the test URL of the webhook and a body such as `{"name": "Ada Example", "email": "ada@example.com", "message": "Hello"}`.

## Before you activate it

The workflow is **inactive** when you import it. Before you activate it:

- **Set your own credential.** Header Auth is selected but no secret ships with the file.
- **Put throttling in front of it.** n8n has no built-in rate limit, and it accepts request bodies up to the configured payload size limit. Use a reverse proxy or gateway that limits request rate and body size.
- **Limit how long execution data is kept.** Executions store the submitted names, addresses and messages. Reduce what is saved and how long, in the n8n execution settings.
- The duplicate list is kept in the workflow data and contains e-mail addresses. Treat it as personal data.

## Required credentials

- `httpHeaderAuth`

## Import

See [how to import a workflow](https://docs.n8n.io/workflows/export-import/).
