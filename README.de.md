<div align="center">

<img src="docs/assets/logo.png" alt="DeepAICode2API" width="128" height="128">

# DeepAICode2API

Ein in Go implementiertes Gateway, das den Upstream-Modelldienst der lokalen
**DeepAI Code Desktop-App** als kompatible **OpenAI- und Anthropic-Schnittstelle**
bereitstellt.

Das Gateway verwendet den API-Schlüssel, den die Desktop-App nach der Anmeldung
schreibt. Ein zusätzlicher Schlüssel ist daher nicht nötig. Die Implementierung
ist reine Go-Standardbibliothek, wird als etwa 10 MB große Einzeldatei ausgeliefert
und verwendet keine externen Abhängigkeiten.

**[中文](README.md) / [English](README.en.md) / Deutsch**

[![ci](https://github.com/2951461586/DeepAICode2API/actions/workflows/ci.yml/badge.svg)](https://github.com/2951461586/DeepAICode2API/actions/workflows/ci.yml)
[![Go](https://img.shields.io/badge/Go-1.26-00ADD8?logo=go&logoColor=white)](https://go.dev)
[![deps](https://img.shields.io/badge/deps-0%20(stdlib)-00ADD8)](go.mod)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

</div>

| Funktion | Beschreibung |
| --- | --- |
| Doppelte Protokolle | OpenAI `/v1/chat/completions`, `/v1/responses`; Anthropic `/v1/messages` |
| Protokollabgleich | Lane 8, `X-DeepAI-Code-Instance` und `/theos`-Check-in |
| Kontopool | Gruppen-Round-Robin, Ausweichwechsel, Kapazitäts-Backoff und kontobezogene Quotensteuerung |
| Konten | Browser-Anmeldung über Google, Apple oder E-Mail/Passwort; Import lokaler Desktop-Zugangsdaten oder manueller API-Schlüssel |
| Konsole | Eingebettete Oberfläche für Konten, Schlüssel, Logs, Statistiken und Einstellungen |
| VS-Code-Erweiterung | Integrierter Gateway im VSIX, Activity-Bar-Seitenleiste und Copilot-Chat-Provider; keine separate Gateway-Installation |
| Sicherheit | Schlüsselprüfung, Administratorkennwort, Same-Origin-Schreibschutz und optional verschlüsselte Zustandsdateien |
| Rückfalltests | 684 Top-Level-Testfälle plus 50 `t.Run`-Untertests, Race-Tests, Linting, Coverage-Gates und Builds |

```text
┌──────────────┐  /v1/chat/completions   ┌────────────────┐   Api-Key + Theos-Header  ┌─────────────────────────────┐
│ OpenAI-SDK   │  /v1/responses          │ DeepAICode2API │  X-DeepAI-Code-Machine   │ https://api.deepai.org      │
│ Claude Code  │  /v1/messages           │   (Gateway)    │ ───────────────────────▶ │ /deepai_code/chat/completions│
│ pi / Cline   │  /v1/models             │                │ ◀─────────────────────── │ /deepai_code/responses      │
└──────────────┘  Streaming / JSON       └───────┬────────┘  OpenAI-kompatibles SSE  └─────────────────────────────┘
                                                   │ automatische Erkennung
                                                   ▼
                          ~/.deepai-code/userdata/secrets/deepai-account.bin
                          {"apiKey":"…","username":"…","isPro":false}
```

---

## 1. Technische Zusammenfassung

DeepAI Code verwendet eine **Electron-Hülle zusammen mit einem lokalen
t3code-Server**. Die Desktop-Anwendung speichert Zugangsdaten in:

```text
<T3CODE_HOME|~/.deepai-code>/userdata/secrets/deepai-account.bin
```

Die Datei enthält Klartext-JSON im Format `{apiKey, username, isPro}`. Der
Gateway liest diese Daten, entfernt Duplikate und verwaltet mehrere Konten
gemeinsam. Die Datei wird standardmäßig mit den Berechtigungen `0600` angelegt.

Wichtige Upstream-Endpunkte:

| Zweck | Methode und Pfad |
| --- | --- |
| Chat | `POST https://api.deepai.org/deepai_code/chat/completions` |
| Responses | `POST https://api.deepai.org/deepai_code/responses` |
| Modellliste | `GET https://api.deepai.org/deepai_code/models` |
| Kontingent | `GET https://api.deepai.org/deepai_code/theos` |
| Nutzung | `GET https://api.deepai.org/get_usage_summary` |
| Spracherkennung | `POST https://api.deepai.org/speech_to_text` |
| Websuche | `POST https://api.deepai.org/deepai_code/web_search` |

Die Authentifizierung erfolgt über den Header `Api-Key`, nicht über
`Authorization`. Der Gateway bildet darüber hinaus die DeepAI-spezifischen
Verbindungs-, Fingerprint- und Check-in-Header ab.

## 2. Unterstützte Schnittstellen

### OpenAI-kompatibel

| Methode | Pfad | Beschreibung |
| --- | --- | --- |
| `GET` | `/v1/models` | Modellkatalog mit DeepAI-Metadaten |
| `POST` | `/v1/chat/completions` | Streaming und Nicht-Streaming; Tools, Bilder und Prompt-Caching |
| `POST` | `/v1/responses` | Passthrough für `openai-responses`-Modelle; Übersetzung für andere Modelle |
| `POST` | `/v1/audio/transcriptions` | Weiterleitung der Upstream-Spracherkennung |
| `POST` | `/v1/audio/translations` | Alias der Transkriptions-Schnittstelle |

### Anthropic-kompatibel

| Methode | Pfad | Beschreibung |
| --- | --- | --- |
| `POST` | `/v1/messages` | Streaming und Nicht-Streaming; `tool_use`, `thinking` und Bilder |
| `POST` | `/v1/messages/count_tokens` | Lokale Schätzung, da der Upstream keine Zähler-Schnittstelle bereitstellt |

## 3. Schnellstart

### 3.1 Ausführbare Datei bauen

```bash
make build
# oder:
go build -o bin/deepaicode2api .
```

### 3.2 Gateway starten

```bash
./bin/deepaicode2api
```

Beim Start werden lokale Desktop-Zugangsdaten automatisch importiert und der
Modellkatalog geladen. Die Konsole ist standardmäßig unter
`http://127.0.0.1:10087/` erreichbar.

Konten können auf drei Arten hinzugefügt werden:

1. Browser-Anmeldung über Google, Apple oder E-Mail/Passwort.
2. Import des lokal angemeldeten Desktop-Clients.
3. Manuelle Eingabe eines API-Schlüssels.

### 3.3 Aufruf mit einer OpenAI-Bibliothek

```bash
curl http://127.0.0.1:10087/v1/chat/completions \
  -H "Authorization: Bearer $DEEPAI2API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "glm-5.3-flash",
    "messages": [{"role":"user","content":"Hallo!"}]
  }'
```

Für Streaming:

```bash
curl -N http://127.0.0.1:10087/v1/chat/completions \
  -H "Authorization: Bearer $DEEPAI2API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "glm-5.3-flash",
    "stream": true,
    "messages": [{"role":"user","content":"Antworte in einem Satz"}]
  }'
```

## 4. Modelle

Der Modellkatalog wird vollständig vom Upstream bezogen. Das Gateway verwendet
eine lokale Cache-Kopie und aliasiert bekannte Namen:

- `deepai`, `deepai-code`, `default`
- `gpt-4`, `gpt-4o`, `gpt-4o-mini`, `gpt-4.1`, `gpt-3.5-turbo`
- `claude-3-5-sonnet`, `claude-sonnet-4`, `claude-3-haiku`
- `deepseek-chat`, `glm-4-flash`

Unbekannte Modellnamen werden standardmäßig auf das freie
Fallback-Modell `glm-5.3-flash` abgebildet. Der strikte Modellmodus in der
Konsole verhindert stattdessen stilles Ersetzen und liefert `404
invalid_request_error` mit ähnlichen Modell-ID-Vorschlägen.

Das Modell `gpt-6-astra` verwendet `api=openai-responses` und muss über
`/v1/responses` aufgerufen werden.

## 5. Kontopool und Maschinen-Fingerprint

Der Kontopool unterstützt:

- gruppierte Round-Robin-Auswahl;
- automatische Wiederholung bei `session_busy`;
- Backoff bei Kapazitätsfehlern;
- Kontingentsuche und -sperrung;
- dauerhafte Bindung von Sitzungen an einen Konten;
- automatisches Überspringen von kontenbezogenen Richtlinienfehlern.

Für Linux wird die Maschinen-ID bevorzugt aus
`/sys/class/dmi/id/product_uuid` beziehungsweise `/etc/machine-id` abgeleitet.
Windows verwendet die firmwarebasierte UUID oder die Registry-MachineGuid;
macOS verwendet `IOPlatformUUID`. Der Rohwert wird nie hochgeladen. Das Gateway
sendet nur einen SHA-256-Wert.

In Containern oder Umgebungen ohne SMBIOS kann die Original-ID fest vorgegeben
werden:

```bash
DEEPAI_MACHINE_ID=<rohe-UUID> ./bin/deepaicode2api
```

## 6. Befehlszeilenoptionen und Umgebungsvariablen

Die vollständige Liste der Optionen steht in `README.md` und `.env.example`.
Wichtige Umgebungsvariablen:

| Variable | Zweck |
| --- | --- |
| `DEEPAI2API_HOST` | Bind-Adresse |
| `DEEPAI2API_PORT` | HTTP-Port; Standard `10087` |
| `DEEPAI2API_KEY` | API-Schlüssel für den Gateway-Zugriff |
| `DEEPAI2API_ADMIN_PW` | Kennwort für administrative Funktionen |
| `DEEPAI_MACHINE_ID` | Rohwert für die lokale Maschinen-ID |
| `DEEPAI_PROOF` | Proof-Modus: `off`, `random` oder `helper` |
| `DEEPAI2API_HISTORY_TTL_HOURS` | Lebensdauer für `/v1/responses`-Historie |
| `DEEPAI2API_HISTORY_MAX_ENTRIES` | Maximale Anzahl gespeicherter Responses-Sitzungen |

Der vollständige und aktuellste Parameterindex befindet sich in der
[englischen README](README.en.md) und in [.env.example](.env.example).

## 7. Docker

```bash
docker compose up -d --build
docker compose logs -f
```

Alternativ ein vorhandenes Image verwenden:

```bash
docker run --rm -p 10087:10087 \
  -e DEEPAI2API_KEY=sk-... \
  ghcr.io/2951461586/deepaicode2api:latest
```

Zugriff auf die Konsole:

```text
http://127.0.0.1:10087/
```

## 8. Tests und Qualitätsprüfungen

```bash
make test
make test-race
make lint
make cover
```

Für die lokale CI-Annäherung:

```bash
sh scripts/lint.sh
bash scripts/coverage-gate.sh
```

Weitere Betriebswerkzeuge sind in [scripts/README.md](scripts/README.md) dokumentiert.

## 9. Architektur

Wichtige Verzeichnisse:

| Pfad | Zweck |
| --- | --- |
| `cmd/` | Programmaufrufe und Befehlszeilen-Komponenten |
| `internal/` | Server-, Pool-, Protocol- und Integrationslogik |
| `docs/` | Reverse Engineering, Änderungen, Tests und Betrieb |
| `scripts/` | CI, Build, Deployment und Diagnosen |
| `.env.example` | Konfigurationsvorlage |

## 10. Bekannte Hinweise

- Der Katalog wird bei jeder Aktualisierung aus dem Upstream übernommen.
- Eine Rückmeldung wie `social_login_required` kann auf Kontenrichtlinien hinweisen.
- `409 session_busy` bedeutet, dass die Zielinstanz gerade ausgelastet ist.
- `lane_version_unsupported` oder HTTP `426` kann auf eine Änderung des
  Lane-Gates hinweisen.
- Bei Verwendung von Proxies sollte jeder Ausgangskanal eine stabile
  Maschinen-ID und Instanz-ID behalten.
- Produktionszustände sollten verschlüsselt werden und das
  `DEEPAI2API_ADMIN_PW` sollte gesetzt sein.

Die ausführlichen technischen Nachweise und Änderungsverläufe stehen in:

- [docs/recon.md](docs/recon.md)
- [docs/changes.md](docs/changes.md)
- [docs/lessons.md](docs/lessons.md)
- [docs/performance.md](docs/performance.md)

## 11. Dokumentationsübersicht

| Datei | Inhalt |
| --- | --- |
| [README.md](README.md) | Chinesisches Original: vollständige Übersicht, Schnittstellen, Parameter und bekannte Grenzen |
| [README.en.md](README.en.md) | Vollständige englische Übersetzung |
| [README.de.md](README.de.md) | Deutsche Übersicht der wichtigsten Inhalte |
| [.env.example](.env.example) | Alle konfigurierbaren Umgebungsvariablen |
| [docs/recon.md](docs/recon.md) | Reverse-Engineering, Endpunkte, Header und Reproduktionsschritte |
| [docs/changes.md](docs/changes.md) | Detaillierte Änderungen und Validierungen |
| [scripts/README.md](scripts/README.md) | Index der Skripte |
| [vscode-extension/README.md](vscode-extension/README.md) | VS-Code-Erweiterung für DeepAICode2API-Modelle in GitHub Copilot Chat |

## 12. Lizenz

MIT. Dieses Projekt repliziert nur die Aufrufkette eines bereits lokal
angemeldeten Clients. Bitte beachte die Nutzungsbedingungen von DeepAI.

Das Logo in `docs/assets/logo.png` und `docs/assets/logo.ico` gehört dem
DeepAI-Code-Desktopprojekt und ist nicht Teil der MIT-Lizenz. Prüfe die
Verwendungsgenehmigung, bevor du das Projekt weiterverbreitest, oder ersetze
das Logo durch ein eigenes.
