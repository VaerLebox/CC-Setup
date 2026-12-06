# 0001 – Monorepo mit TypeScript, pnpm und Turborepo

- Status: angenommen
- Datum: 2026-12-06

## Kontext

Alle Heimprojekte (PC-Dienste, Web-Oberflächen, Handy-Apps) werden von KI-Agenten entwickelt.
Der Besitzer liest keinen Code; Qualität muss durch einheitliche Werkzeuge und Prüfungen
sichergestellt werden.

## Entscheidung

- Ein Monorepo, pnpm-Workspaces, Turborepo für Aufgaben und Caching.
- TypeScript (strict) überall: Node.js für PC-Dienste, React für Web, Expo/React Native für Mobil.
- Gemeinsamer Code in `packages/shared`.
- Vitest für Tests (Mobil: Jest, wie von Expo vorgesehen), ESLint + Prettier.

## Alternativen

- Python-Backend + Flutter-App: zwei Sprachen, zwei Werkzeugketten, kein gemeinsamer Code
  zwischen Handy und PC.
- Ein Repo pro Projekt: Regeln, Agenten und Pipeline müssten in jedem Repo gepflegt werden.

## Folgen

- Eine Sprache und eine Pipeline für alles; Protokoll-Typen werden zwischen Handy und PC geteilt.
- Neue Apps erben Konfiguration und Prüfungen automatisch.
