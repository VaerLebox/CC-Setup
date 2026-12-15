# Apps

Jede eigenständige Anwendung bekommt hier einen eigenen Ordner.

Vorhanden:

- `n8n-portfolio/` – n8n-Workflows und Prüfungen für das Portfolio
- `agent-lobby/` – Desktop-App (Tauri 2) der Agenten-Lobby
- `agent-dashboard/` – lokales Dashboard für Issues, PRs und Agenten

Geplant:

- `pc-server/` – lokaler Dienst auf dem PC
- `web/` – Web-Oberfläche
- `mobile/` – Handy-App (Expo / React Native)

Neue Apps legt ein Agent über ein Issue an. Sie erben automatisch Lint-, Test- und
Sicherheitsregeln aus dem Root des Repos.
