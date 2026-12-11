# Contact request intake via signed webhook

A webhook accepts contact requests as JSON, verifies an HMAC signature, answers at once with a fixed status code, and only then sorts out spam and duplicates and lets Claude triage the message.

<p align="center">
  <img src="screenshot.png" width="900" alt="The contact request intake workflow in the n8n canvas">
</p>

## Problem

A public endpoint receives forged and replayed calls, broken input, bots and messages that try to steer an AI. Without checks, bad data travels into the next system, error messages can reveal internals, and personal data piles up.

## Technique shown

- **Signature:** every call carries `X-Signature: t=UNIX_SECONDS,v1=HEX`. The value is the HMAC-SHA256 (hex) of `UNIX_SECONDS.RAW_BODY`, computed from the unchanged request bytes (webhook option **Raw Body**). The secret lives only in a Crypto credential.
- **Replay window:** a timestamp more than 300 seconds away from the server time is rejected.
- **Constant-time compare:** a Code node XORs all 64 characters and never exits early. No `require` is used anywhere.
- **One 401:** a missing or malformed header (length and format are checked first), a wrong signature and a timestamp outside the window all give the same `401` with a fixed body.
- **Reply first, process later:** after the signature and the form checks the sender gets `202` at once. Spam, duplicates and Claude come afterwards and can never change the answer. Honeypot, duplicate and new requests all get the same `202`.
- **Claude triage:** only the message text goes to Claude, wrapped as untrusted data, without tools. The result must be exactly `topic` (`sales`, `support`, `billing`, `partnership`, `other`) and `urgency` (`low`, `normal`, `high`). A separate step checks this again and falls back to `other` / `normal` on anything else, including errors and timeouts.
- **Duplicates without addresses:** only an HMAC-SHA256 of the normalized address (`trim`, Unicode NFC, lower case) is kept in the workflow data, at most 1000 entries. It uses a second Crypto credential, so the signature secret is never reused.
- **Fixed answers:** `202` `{"status":"accepted"}`, `400` `{"status":"error","message":"Invalid request."}`, `401` `{"status":"error","message":"Unauthorized."}` and `500` `{"status":"error","message":"Internal error."}`. They never contain parts of the input or an n8n error text.

## How it works

1. **Contact request webhook** takes a `POST` request with the raw body and answers through Respond to Webhook nodes.
2. **Check signature header** checks length, format and the 300 second window, without reading the body. **Header valid?** sends failures to **Respond unauthorized**.
3. **Raw body to text** and **Compute HMAC** build the expected signature. **Compare signature** compares in constant time, **Signature valid?** decides.
4. **Validate request** checks type, length, allowed fields (`name` up to 100, `email` up to 254, `message` up to 5000, optional hidden field `website`) and a simple e-mail pattern. **Is valid?** answers `400` or `202`.
5. **Honeypot filled?** ends in **Discard spam**. Otherwise **Hash email**, **Check duplicate** and **Is duplicate?** continue.
6. **Triage with Claude** returns topic and urgency, **Validate triage** enforces the fixed lists, **Hand off request** is an empty placeholder for your own step.
7. Errors before the reply lead to **Respond internal error** (`500`). Errors after the reply only end the run.

## Signature example (test values only)

Secret: `test-secret-do-not-use`. Body, byte for byte:

```
{"name":"Ada Example","email":"ada@example.com","message":"Hello"}
```

Timestamp `1700000000` gives the signed text `1700000000.{"name":"Ada Example",...}` and this header:

```
X-Signature: t=1700000000,v1=c5d5657bc7958b2e1ab4cfc7896934c46bd33fe834eb34e5413b84e9981ea7a5
```

Use a current timestamp for a real test, because old ones are rejected. In a shell: `printf '%s' "$t.$body" | openssl dgst -sha256 -hmac "$secret"`. Send the body exactly as signed (for example `curl --data-binary`).

## Setup

1. Import `workflow.json` into n8n.
2. Create two **Crypto** credentials with your own random secrets of at least 32 bytes each: one as HMAC secret for the signature check (**Compute HMAC**), a different one for **Hash email**. Select your Anthropic credential on **Claude model**.
3. Test with test data only, through the test URL of the webhook.

## Before you activate it

The workflow is **inactive** when you import it. Before you activate it:

- **Set your own credentials.** No secret ships with the file. Never reuse the example secret.
- **Put throttling or an IP allowlist in front of it.** n8n has no built-in rate limit and accepts bodies up to the configured payload size limit.
- **Limit how long execution data is kept.** Executions contain the plain request, including name, address and message. Set `saveDataSuccessExecution` to `none` in the workflow settings (the export does not carry it) and set `EXECUTIONS_DATA_MAX_AGE` / pruning. Also set a workflow timeout, for example 60 seconds, so a stuck Claude call ends.
- **Do not test in public.** When the test webhook is not listening, n8n answers `404` with an error text that can contain internals.
- The duplicate list holds only keyed hashes, but changing the second secret empties it in practice.

## Required credentials

- `anthropicApi`
- `crypto`

## Import

See [how to import a workflow](https://docs.n8n.io/workflows/export-import/).
