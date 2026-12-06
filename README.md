# CC-Setup

Eine Entwicklungsumgebung, in der spezialisierte Claude-Code-Agenten Heimprojekte bauen.
Du sprichst nur mit dem **Moderator**. Er versteht, was du willst, schreibt daraus GitHub-Issues,
verteilt die Arbeit an Spezialisten (Backend, Frontend, Mobile, Tests, Security, Review, DevOps)
und meldet dir das Ergebnis. Ein Pull Request wird nur dann automatisch gemerged, wenn alle
Prüfungen grün sind.

## Ablauf

1. Du beschreibst im Chat, was du möchtest.
2. Der Moderator schreibt Issues mit prüfbaren Akzeptanzkriterien.
3. Spezialisten-Agenten setzen sie auf eigenen Branches um, mit Tests.
4. Jeder PR durchläuft: Format, Lint, Typen, Tests (≥ 80 % Abdeckung), Build unter Linux und
   Windows, CodeQL, Geheimnis-Suche, Abhängigkeits-Prüfung und ein KI-Review.
5. Sind alle Prüfungen grün, merged GitHub automatisch. Sonst geht der PR zurück an den Agenten.

## Loslegen

Einmalige Einrichtung: siehe [docs/einrichtung.md](docs/einrichtung.md). Danach im Repo-Ordner:

```sh
claude
```

## Aufbau

| Ordner               | Inhalt                                                    |
| -------------------- | --------------------------------------------------------- |
| `.claude/agents/`    | Moderator und Spezialisten-Agenten                        |
| `.claude/hooks/`     | Sicherheits-Wächter, Formatierer, Prüfung vor "fertig"    |
| `.github/workflows/` | CI, Sicherheits-Scans, KI-Review                          |
| `apps/`              | Anwendungen (PC-Dienst, Web, Handy-App)                   |
| `packages/shared/`   | gemeinsamer Code                                          |
| `docs/`              | Einrichtung, Architekturentscheidungen, Bedrohungsmodelle |

Mehr zum Zusammenspiel: [docs/arbeitsweise.md](docs/arbeitsweise.md).
