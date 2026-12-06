---
description: Zeigt den aktuellen Stand – offene Issues, laufende PRs und deren Prüfungen.
---

Ermittle den aktuellen Stand des Repos und berichte Marc in einfachen Worten:

1. `gh issue list --state open --limit 30`
2. `gh pr list --state open --json number,title,isDraft,statusCheckRollup,autoMergeRequest`
3. Für PRs mit fehlgeschlagenen Prüfungen: `gh pr checks <nr>`

Antworte mit: was gerade in Arbeit ist, was auf Marc wartet (mit Link), was zuletzt fertig wurde.
