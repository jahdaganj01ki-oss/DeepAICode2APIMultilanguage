# DeepAICode2API Copilot Models

Diese VS-Code-Erweiterung enthält den DeepAICode2API-Gateway. Sie startet und
beendet ihn automatisch; ein separates Gateway muss weder installiert noch
gestartet werden. Die enthaltenen Modelle erscheinen als Language-Model-Provider
im Modellpicker des GitHub Copilot Chats und lassen sich dort für normale Chats
und Agent-Modus auswählen. Die Erweiterung ändert nicht die von GitHub angebotenen
Copilot-Modelle und kann die aktive Auswahl nicht selbst umschalten.

## Installation

Lade `deepaicode2api-copilot-models-0.1.0.vsix` als Artefakt aus dem GitHub-
Actions-Lauf **VS Code Extension** herunter. Die Datei lässt sich mit
`code --install-extension deepaicode2api-copilot-models-0.1.0.vsix` installieren
oder über **Extensions: Install from VSIX...** in VS Code auswählen.

## Einrichtung

1. Öffne in der Activity Bar **DeepAI Models**.
2. Melde dich über **Mit DeepAI anmelden** an, importiere eine lokale DeepAI-Code-
   Anmeldung oder füge einen DeepAI-API-Schlüssel direkt in der Ansicht hinzu.
   Danach lädt die Erweiterung den aktuellen Modellkatalog und stellt alle dort
   verfügbaren Modelle im Copilot-Modellpicker bereit.
3. Öffne den Copilot Chat und wähle im Modellpicker **DeepAICode2API** und
   anschließend das gewünschte Modell.

Der Gateway-Prozess bindet ausschließlich an Loopback, wird mit einem zufällig
erzeugten Verschlüsselungsschlüssel geschützt und speichert Kontodaten unter
dem VS-Code-Erweiterungsspeicher. Er liest `GET /v1/models` und sendet
Chat-Anfragen mit Streaming an `/v1/chat/completions`. Modelle, die
`api: openai-responses` melden, werden automatisch über `/v1/responses`
angesprochen. Bildinhalte und Tool-Aufrufe werden unterstützt, sofern das Modell
den jeweiligen Inhaltstyp unterstützt.

## VS Code, Codespaces und Remote

Die Erweiterung läuft als Workspace-Erweiterung im Extension Host und startet
dort die passende mitgelieferte Gateway-Version. Damit funktioniert sie in
lokalem VS Code sowie in GitHub Codespaces und anderen per Remote geöffneten
Codespaces. Die Gateway-Binärdatei wird versionssicher im Erweiterungsspeicher
abgelegt, damit ein Neustart keinen noch laufenden Gateway-Prozess unterbricht.
Es ist keine Gateway-URL einzurichten.

Unterstützt werden Windows x64/ARM64, macOS x64/ARM64 und Linux x64/ARM64
(einschließlich Codespaces). Die Erweiterung selbst benötigt keinen zusätzlichen
Copilot-Token. Der GitHub-Copilot-Administrator kann die BYOK-/Language-Model-
Provider-Richtlinie für Business- und Enterprise-Konten deaktivieren.

## Entwicklung und Paketierung

Die VSIX-Datei wird durch den GitHub-Actions-Workflow **VS Code Extension**
erstellt. Er läuft bei Pull Requests, bei passenden Änderungen auf `main` sowie
manuell über **Actions → VS Code Extension → Run workflow**. Die fertige Datei
kann anschließend unter **Artifacts** des Workflow-Laufs heruntergeladen werden.
Der Build enthält die Gateway-Binärdateien für alle unterstützten Plattformen.

Für lokale Entwicklung und Tests werden Node.js, npm und Go 1.26+ benötigt:

```sh
npm install
npm test
```

Die Erweiterung benötigt VS Code 1.104 oder neuer.
