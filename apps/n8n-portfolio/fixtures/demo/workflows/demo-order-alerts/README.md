# Order alerts (demo)

Receives new orders by webhook and alerts the team about large ones.

<img src="screenshot.png" width="600" alt="The demo workflow in the n8n canvas">

## Problem

Large orders need quick attention, but the team does not want to watch a dashboard all day.

## Technique shown

Webhook trigger, REST enrichment, IF branching and a chat notification.

## How it works

1. A webhook receives the order as JSON.
2. The order is enriched with data from a REST API.
3. An IF node checks whether the total is above the threshold.
4. Large orders are announced in the team chat; all others are ignored.

## Setup

1. Import `workflow.json` into n8n.
2. Create the chat credential and select it in the notification node.
3. Activate the workflow and send a test order to the webhook URL.

## Required credentials

- `slackApi`

## Import

See [how to import a workflow](https://docs.n8n.io/workflows/export-import/).
