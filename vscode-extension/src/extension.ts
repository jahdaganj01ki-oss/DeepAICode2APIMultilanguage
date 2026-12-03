import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { errorMessage, GatewayModel, isRecord } from './client';
import { GatewayProcessManager } from './gateway';
import { DeepAIChatModelProvider } from './provider';

const viewId = 'deepaiCopilot.settings';
let activeGateway: GatewayProcessManager | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const gateway = new GatewayProcessManager(context);
  activeGateway = gateway;
  const provider = new DeepAIChatModelProvider(async () => ({
    endpoint: await gateway.ensureStarted(),
    apiKey: '',
  }));
  context.subscriptions.push(
    vscode.lm.registerLanguageModelChatProvider('deepai', provider),
    vscode.window.registerWebviewViewProvider(
      viewId,
      new SettingsViewProvider(gateway, provider),
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.commands.registerCommand('deepaiCopilot.manage', async () => {
      await vscode.commands.executeCommand('workbench.action.focusView', viewId);
    }),
  );
}

export async function deactivate(): Promise<void> {
  await activeGateway?.stop();
  activeGateway = undefined;
}

class SettingsViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private loginSessionId = '';
  private loginPollTimer: ReturnType<typeof setInterval> | undefined;
  private loginDeadline = 0;
  private loginPolling = false;

  constructor(
    private readonly gateway: GatewayProcessManager,
    private readonly provider: DeepAIChatModelProvider,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.getHtml(view.webview);
    view.webview.onDidReceiveMessage((message: unknown) => this.handleMessage(message));
    view.onDidDispose(() => this.stopLoginPolling());
  }

  private async handleMessage(message: unknown): Promise<void> {
    if (!isRecord(message) || typeof message.type !== 'string') {
      return;
    }
    try {
      switch (message.type) {
        case 'ready':
        case 'refresh':
          await this.refreshAll();
          break;
        case 'importDesktop':
          await this.importDesktopAccount();
          break;
        case 'addApiKey':
          await this.addApiKey(message);
          break;
        case 'signIn':
          await this.startLogin();
          break;
        case 'completeLogin':
          await this.completeLogin(message);
          break;
        case 'openChat':
          await vscode.commands.executeCommand('workbench.action.chat.open');
          break;
        default:
          break;
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      await this.post({ type: 'status', text, error: true });
    }
  }

  private async refreshAll(): Promise<void> {
    const endpoint = await this.gateway.ensureStarted();
    const overviewResponse = await fetch(`${endpoint}/admin/api/overview`);
    if (!overviewResponse.ok) {
      throw new Error(await errorMessage(overviewResponse));
    }
    const overview: unknown = await overviewResponse.json();
    if (!isRecord(overview)) {
      throw new Error('Der integrierte Gateway hat eine ungültige Statusantwort geliefert.');
    }
    const accountCount = typeof overview.accounts === 'number' ? overview.accounts : 0;
    const readyCount = typeof overview.ready === 'number' ? overview.ready : 0;
    if (accountCount > 0) {
      await this.adminRequest('/admin/api/models', {
        method: 'POST',
        body: JSON.stringify({}),
      });
    }
    const models = await this.provider.refresh();
    await this.post({ type: 'accounts', total: accountCount, ready: readyCount });
    await this.post({ type: 'models', models: models.map(toViewModel) });
    const accountNotice = accountCount === 0
      ? ' Noch kein DeepAI-Konto verbunden; melde dich an oder importiere einen Schlüssel.'
      : ` ${readyCount} von ${accountCount} Konto/Konten einsatzbereit.`;
    await this.post({
      type: 'status',
      text: `${models.length} Modell${models.length === 1 ? '' : 'e'} geladen.${accountNotice}`,
      error: false,
    });
  }

  private async importDesktopAccount(): Promise<void> {
    const result = await this.adminRequest('/admin/api/accounts', {
      method: 'POST',
      body: JSON.stringify({ action: 'import' }),
    });
    const count = isRecord(result) && typeof result.count === 'number' ? result.count : 0;
    await this.post({ type: 'status', text: `${count} lokales Konto/Konten importiert.`, error: false });
    await this.refreshAll();
  }

  private async addApiKey(message: Record<string, unknown>): Promise<void> {
    if (typeof message.apiKey !== 'string' || message.apiKey.trim().length === 0) {
      throw new Error('Bitte einen DeepAI-API-Schlüssel eingeben.');
    }
    await this.adminRequest('/admin/api/accounts', {
      method: 'POST',
      body: JSON.stringify({ action: 'manual', api_key: message.apiKey.trim(), name: 'VS Code' }),
    });
    await this.post({ type: 'clearApiKey' });
    await this.post({ type: 'status', text: 'DeepAI-Konto hinzugefügt.', error: false });
    await this.refreshAll();
  }

  private async startLogin(): Promise<void> {
    const endpoint = await this.gateway.ensureStarted();
    const startResponse = await fetch(`${endpoint}/admin/api/login/start`, { method: 'POST' });
    if (!startResponse.ok) {
      throw new Error(await errorMessage(startResponse));
    }
    const start: unknown = await startResponse.json();
    if (!isRecord(start) || typeof start.session_id !== 'string' || typeof start.open_url !== 'string') {
      throw new Error('Der integrierte Gateway hat keine gültige Login-Sitzung erstellt.');
    }
    const redirect = await fetch(new URL(start.open_url, endpoint), { redirect: 'manual' });
    const loginUrl = redirect.headers.get('location');
    if (!loginUrl || new URL(loginUrl).protocol !== 'https:') {
      throw new Error('Die sichere DeepAI-Anmeldeseite konnte nicht geöffnet werden.');
    }
    const opened = await vscode.env.openExternal(vscode.Uri.parse(loginUrl));
    if (!opened) {
      throw new Error('VS Code konnte den externen Browser nicht öffnen.');
    }
    this.loginSessionId = start.session_id;
    this.startLoginPolling();
    await this.post({
      type: 'status',
      text: vscode.env.remoteName
        ? 'Browser-Anmeldung gestartet. Falls die Rückleitung im Remote-Codespace nicht funktioniert, kopiere die URL aus der Browser-Adresszeile in das Rückleitungsfeld unten.'
        : 'Browser-Anmeldung gestartet. Nach Abschluss wird das Konto automatisch übernommen.',
      error: false,
    });
  }

  private startLoginPolling(): void {
    this.stopLoginPolling();
    this.loginDeadline = Date.now() + 10 * 60 * 1000;
    this.loginPollTimer = setInterval(() => {
      void this.pollLogin();
    }, 1500);
  }

  private stopLoginPolling(): void {
    if (this.loginPollTimer) {
      clearInterval(this.loginPollTimer);
      this.loginPollTimer = undefined;
    }
  }

  private async pollLogin(): Promise<void> {
    if (!this.loginSessionId || this.loginPolling) {
      return;
    }
    if (Date.now() >= this.loginDeadline) {
      this.loginSessionId = '';
      this.stopLoginPolling();
      await this.post({ type: 'status', text: 'Die Browser-Anmeldung ist abgelaufen. Bitte starte sie erneut.', error: true });
      return;
    }
    this.loginPolling = true;
    try {
      const result = await this.adminRequest('/admin/api/login/poll', {
        method: 'POST',
        body: JSON.stringify({ session_id: this.loginSessionId }),
      });
      if (!isRecord(result) || typeof result.status !== 'string') {
        throw new Error('Der Gateway hat eine ungültige Login-Antwort geliefert.');
      }
      if (result.status === 'ok') {
        this.loginSessionId = '';
        this.stopLoginPolling();
        await this.post({ type: 'status', text: 'DeepAI-Konto erfolgreich verbunden.', error: false });
        await this.refreshAll();
      } else if (result.status === 'error' || result.status === 'expired') {
        this.loginSessionId = '';
        this.stopLoginPolling();
        throw new Error(typeof result.error === 'string' ? result.error : 'Die Login-Sitzung ist abgelaufen. Bitte erneut anmelden.');
      }
    } catch (error) {
      this.loginSessionId = '';
      this.stopLoginPolling();
      const text = error instanceof Error ? error.message : String(error);
      await this.post({ type: 'status', text, error: true });
    } finally {
      this.loginPolling = false;
    }
  }

  private async completeLogin(message: Record<string, unknown>): Promise<void> {
    if (!this.loginSessionId) {
      throw new Error('Es läuft keine Browser-Anmeldung. Starte zuerst „Mit DeepAI anmelden“.');
    }
    if (typeof message.callback !== 'string' || message.callback.trim().length === 0) {
      throw new Error('Bitte die vollständige Rückleitungs-URL aus der Browser-Adresszeile einfügen.');
    }
    const sessionId = this.loginSessionId;
    this.stopLoginPolling();
    this.loginSessionId = '';
    try {
      const result = await this.adminRequest('/admin/api/login/callback', {
        method: 'POST',
        body: JSON.stringify({ session_id: sessionId, callback: message.callback.trim() }),
      });
      if (!isRecord(result) || result.status !== 'ok') {
        throw new Error(isRecord(result) && typeof result.error === 'string' ? result.error : 'Die Browser-Anmeldung konnte nicht abgeschlossen werden.');
      }
    } catch (error) {
      this.loginSessionId = sessionId;
      this.startLoginPolling();
      throw error;
    }
    await this.post({ type: 'clearCallback' });
    await this.post({ type: 'status', text: 'DeepAI-Konto erfolgreich verbunden.', error: false });
    await this.refreshAll();
  }

  private async adminRequest(path: string, init: RequestInit): Promise<unknown> {
    const endpoint = await this.gateway.ensureStarted();
    const response = await fetch(`${endpoint}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    });
    if (!response.ok) {
      throw new Error(await errorMessage(response));
    }
    return response.json() as Promise<unknown>;
  }

  private async post(message: Record<string, unknown>): Promise<void> {
    await this.view?.webview.postMessage(message);
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = getNonce();
    const csp = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';`;
    return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DeepAICode2API Copilot Modelle</title>
  <style>
    body { padding: 0 16px 20px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
    h2 { margin: 18px 0 8px; font-size: 1.15em; }
    p { line-height: 1.45; }
    .hint { color: var(--vscode-descriptionForeground); }
    label { display: block; margin: 14px 0 5px; font-weight: 600; }
    input, textarea { box-sizing: border-box; width: 100%; padding: 6px 8px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
    textarea { min-height: 72px; resize: vertical; }
    button { margin: 10px 8px 0 0; padding: 6px 10px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; cursor: pointer; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
    button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
    #status { margin-top: 12px; white-space: pre-wrap; }
    #status.error { color: var(--vscode-errorForeground); }
    .model { padding: 10px 0; border-top: 1px solid var(--vscode-panel-border); overflow-wrap: anywhere; }
    .model-name { font-weight: 600; }
    .model-meta { margin-top: 3px; color: var(--vscode-descriptionForeground); font-size: 0.9em; }
    code { font-family: var(--vscode-editor-font-family); }
  </style>
</head>
<body>
  <h2>DeepAICode2API</h2>
  <p class="hint">Der integrierte Gateway startet automatisch im Hintergrund. Es ist keine separate Installation oder Gateway-URL erforderlich.</p>
  <p id="accounts" class="hint">Kontostatus wird geladen…</p>
  <div>
    <button id="signIn">Mit DeepAI anmelden</button>
    <button id="importDesktop" class="secondary">Lokale DeepAI-Anmeldung importieren</button>
  </div>
  <label for="apiKey">DeepAI-API-Schlüssel hinzufügen</label>
  <input id="apiKey" type="password" autocomplete="new-password" placeholder="Schlüssel wird verschlüsselt im Gateway gespeichert">
  <button id="addApiKey" class="secondary">Konto hinzufügen</button>
  <label for="callback">Browser-Rückleitung (falls die automatische Anmeldung nicht funktioniert)</label>
  <textarea id="callback" spellcheck="false" placeholder="Vollständige http://127.0.0.1:…/auth-callback?code=…&state=… URL"></textarea>
  <button id="completeLogin" class="secondary">Anmeldung abschließen</button>
  <div>
    <button id="refresh" class="secondary">Modelle aktualisieren</button>
  </div>
  <p id="status" role="status" aria-live="polite"></p>
  <h2>Verfügbare Modelle</h2>
  <div id="models" class="hint">Noch keine Modelle geladen.</div>
  <p class="hint">Wähle ein Modell direkt im Copilot-Chat-Modellpicker. VS Code erlaubt Erweiterungen nicht, die aktive Copilot-Chat-Auswahl programmatisch umzuschalten.</p>
  <button id="openChat" class="secondary">Copilot-Chat öffnen</button>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const apiKey = document.getElementById('apiKey');
    const callback = document.getElementById('callback');
    const status = document.getElementById('status');
    const accounts = document.getElementById('accounts');
    const models = document.getElementById('models');
    document.getElementById('signIn').addEventListener('click', () => vscode.postMessage({ type: 'signIn' }));
    document.getElementById('importDesktop').addEventListener('click', () => vscode.postMessage({ type: 'importDesktop' }));
    document.getElementById('addApiKey').addEventListener('click', () => {
      vscode.postMessage({ type: 'addApiKey', apiKey: apiKey.value });
      apiKey.value = '';
    });
    document.getElementById('completeLogin').addEventListener('click', () => {
      vscode.postMessage({ type: 'completeLogin', callback: callback.value });
    });
    document.getElementById('refresh').addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
    document.getElementById('openChat').addEventListener('click', () => vscode.postMessage({ type: 'openChat' }));
    window.addEventListener('message', (event) => {
      const message = event.data;
      if (message.type === 'status') {
        status.textContent = message.text;
        status.classList.toggle('error', message.error);
      }
      if (message.type === 'accounts') {
        accounts.textContent = 'Konten: ' + message.total + ' · einsatzbereit: ' + message.ready;
      }
      if (message.type === 'clearApiKey') apiKey.value = '';
      if (message.type === 'clearCallback') callback.value = '';
      if (message.type === 'models') {
        models.replaceChildren();
        if (message.models.length === 0) {
          models.textContent = 'Keine Modelle geladen.';
        }
        for (const model of message.models) {
          const item = document.createElement('div');
          item.className = 'model';
          const name = document.createElement('div');
          name.className = 'model-name';
          name.textContent = model.name;
          const id = document.createElement('div');
          id.className = 'model-meta';
          id.textContent = model.id;
          const meta = document.createElement('div');
          meta.className = 'model-meta';
          meta.textContent = model.detail + (model.responses ? ' · Responses API' : '');
          item.append(name, id, meta);
          models.append(item);
        }
      }
    });
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
  }
}

function toViewModel(model: GatewayModel): Record<string, unknown> {
  return {
    id: model.id,
    name: model.name,
    detail: model.free ? 'Kostenlos' : model.theosPerRequest ? `${model.theosPerRequest} Theos pro Anfrage` : 'Kosten nicht angegeben',
    responses: model.api === 'openai-responses',
  };
}

function getNonce(): string {
  return randomBytes(16).toString('hex');
}
