# Overdue reminders (demo)

Calculates a reminder level in a sub-workflow and notifies the team.

<img src="screenshot.png" width="600" alt="The main workflow in the n8n canvas">

<img src="screenshot-sub-demo-level.png" width="600" alt="The sub-workflow in the n8n canvas">

## Setup

1. Import [sub-demo-level.json](sub-demo-level.json) into n8n first.
2. Import `workflow.json` into n8n.
3. In the node "Calculate level", select "Dunning level (demo)" from the workflow list.
4. Create the chat credential and select it in the notification node.

## Required credentials

- `slackApi`

## Import

See [how to import a workflow](https://docs.n8n.io/workflows/export-import/).
