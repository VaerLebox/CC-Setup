# n8n Automation Portfolio

<p align="center">Sanitized n8n workflows that combine AI agents with fixed rules and a human in the loop.</p>

<p align="center">
  <img src="https://img.shields.io/badge/n8n-workflows-EA4B71" alt="n8n workflows">
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="License: MIT">
</p>

Working prototypes for automations where plain rules and people keep control, and where an AI model does the reading and judging when one is used. Each workflow comes as an importable `workflow.json`, a screenshot and a README that explains the problem, the technique and the setup. They are meant for test data and never send anything to customers on their own.

## Prototypes

| Preview                                                                                                                                                                                 | Prototype                                                                          | Problem                                                                                                  | Technique                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| <a href="workflows/invoice-extraction-from-emails"><img src="workflows/invoice-extraction-from-emails/screenshot.png" width="280" alt="AI invoice extraction from e-mails"></a>         | [AI invoice extraction from e-mails](workflows/invoice-extraction-from-emails)     | Typing invoice data into a table is slow, and trusting an AI model blindly with financial data is risky. | Two Claude models, rule-based validation, prompt-injection check, Google Sheets                          |
| <a href="workflows/customer-message-classification"><img src="workflows/customer-message-classification/screenshot.png" width="280" alt="Multi-agent classification"></a>               | [Multi-agent classification](workflows/customer-message-classification)            | One AI answer can be wrong or overconfident, and wrong routing of customer mail costs time.              | Three Claude classifiers, weighted vote, human escalation, n8n form                                      |
| <a href="workflows/contact-request-intake-via-webhook"><img src="workflows/contact-request-intake-via-webhook/screenshot.png" width="280" alt="Contact request intake via webhook"></a> | [Contact request intake via webhook](workflows/contact-request-intake-via-webhook) | A public form endpoint receives broken input, bots and repeated submissions.                             | Webhook with HMAC signature check, strict validation, honeypot, bounded duplicate check, fixed answers   |
| <a href="workflows/overdue-invoice-reminders"><img src="workflows/overdue-invoice-reminders/screenshot.png" width="280" alt="Overdue invoice reminders"></a>                            | [Overdue invoice reminders](workflows/overdue-invoice-reminders)                   | Chasing late payments is easy to forget, and a dunning letter one day too early is embarrassing.         | Payment reconciliation, level stored between runs, human approval by form, sub-workflow, weekly schedule |

## How to import a workflow

1. Open the folder of a prototype and download `workflow.json`.
2. In n8n, create a new workflow and choose **Import from File** in the workflow menu, or copy the file content and paste it onto the canvas.
3. Create the credentials listed in the prototype README and select them in the nodes.
4. Some prototypes bring a sub-workflow file (`sub-*.json`). Import it first, then `workflow.json`, then select it in the calling node, as described in the prototype README.

More in the [n8n import guide](https://docs.n8n.io/workflows/export-import/). General information about n8n: [n8n.io](https://n8n.io).

## License

MIT, see [LICENSE](LICENSE).
