# Sicherheit

## Sicherheitslücke melden

Bitte melde Sicherheitslücken **nicht** als öffentliches Issue, sondern über
[GitHub Security Advisories](https://github.com/VaerLebox/CC-Setup/security/advisories/new).

## Wie dieses Repo geschützt ist

- Jeder Pull Request durchläuft Lint, Typprüfung, Tests mit Mindestabdeckung, Build,
  CodeQL, Geheimnis-Suche (gitleaks), Dependency Review und ein KI-Review.
- `main` ist geschützt: nur Squash-Merges über PRs, alle Prüfungen müssen grün sein.
- Änderungen an Workflows und Agenten-Regeln brauchen die Freigabe des Besitzers.
- GitHub Actions sind auf Commit-SHAs festgenagelt; Dependabot hält sie aktuell.
