# Multi-agent classification of customer messages

Three Claude classifiers vote on the category of a customer message, and unclear cases are escalated to a human.

<p align="center">
  <img src="screenshot.png" width="900" alt="The classification workflow in the n8n canvas">
</p>

## Problem

Customer mails must reach the right team quickly. A single AI answer can be wrong or overconfident, and wrong routing costs time or annoys customers.

## Technique shown

Three independent classifiers receive the same message, each running on a different Claude model: Sonnet 5.5, Haiku 5.5 and Fable 5.2. Their votes are weighted by confidence. The workflow escalates to a human when the classifiers disagree, when the average confidence of the winning votes is below 0.7, or when fewer than two valid votes are available. Clear cases are routed by category, and complaints and inquiries get a reply draft that a human must approve. **Nothing is ever sent automatically.**

Technical failures are kept apart from honest disagreement: an escalation is labeled `TECHNICAL FAILURE` when fewer than two classifiers delivered a valid answer, and `VOTE PROBLEM` when the classifiers disagree, tie or are not confident enough. A single failed classifier is skipped and reported in the result.

Possible extension: classifiers from different providers would make the votes even more independent than different models from one provider.

## How it works

1. A form starts the workflow. On page 1 you pick one of five built-in samples (0 complaint, 1 order, 2 inquiry, 3 spam, 4 borderline) or **Own email**.
2. With **Own email**, page 2 asks for a subject (up to 200 characters) and a body (up to 5000 characters).
3. Three Claude classifiers assign the message to complaint, order, inquiry or other, each with a confidence value and a short reason.
4. A code node counts the votes weighted by confidence and checks for disagreement, a tie, low confidence and failed classifiers.
5. Unclear cases go to **Escalate to human**, labeled `TECHNICAL FAILURE` or `VOTE PROBLEM`.
6. A switch routes clear cases by category and sets target channel and priority; spam and other messages are discarded.
7. For complaints and inquiries the reply draft is written by Fable 5.2 (Claude Model D) and needs human approval.
8. A final code node builds the outgoing message (recipient, subject, priority, draft) without sending anything.

## Setup

1. Import `workflow.json` into n8n.
2. Create an Anthropic credential and select it in the four Claude model nodes.
3. Open the form URL of the first node and try the samples or your own text. Use test data only.
4. To use it for real, replace the form with a mail trigger and the final code node with real send steps, keeping the human approval.

## Required credentials

- `anthropicApi`

## Import

See [how to import a workflow](https://docs.n8n.io/workflows/export-import/).
