import * as vscode from 'vscode';
import {
  errorMessage,
  GatewayModel,
  GatewaySettings,
  isRecord,
  parseModels,
  readServerSentEvents,
} from './client';

const cacheDurationMs = 30_000;

interface ChatContentText {
  type: 'text';
  text: string;
}

interface ChatContentImage {
  type: 'image_url';
  image_url: { url: string };
}

type ChatContentPart = ChatContentText | ChatContentImage;

interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface ChatRequestMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ChatContentPart[] | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

interface ResponsesTextPart {
  type: 'input_text';
  text: string;
}

interface ResponsesImagePart {
  type: 'input_image';
  image_url: string;
}

type ResponsesContentPart = ResponsesTextPart | ResponsesImagePart;

type ResponsesInputItem =
  | { role: 'user' | 'assistant'; content: ResponsesContentPart[] }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

interface ToolCallAccumulator {
  callId: string;
  name: string;
  arguments: string;
}

export class DeepAIChatModelProvider implements vscode.LanguageModelChatProvider {
  private readonly informationEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeLanguageModelChatInformation = this.informationEmitter.event;
  private cachedModels: GatewayModel[] | undefined;
  private cachedAt = 0;

  constructor(private readonly getSettings: () => Promise<GatewaySettings>) {}

  async provideLanguageModelChatInformation(
    options: vscode.PrepareLanguageModelChatModelOptions,
    token: vscode.CancellationToken,
  ): Promise<vscode.LanguageModelChatInformation[]> {
    const settings = await this.getSettings();
    if (!settings.endpoint) {
      return [];
    }
    if (options.silent && this.cachedModels && Date.now() - this.cachedAt < cacheDurationMs) {
      return this.toModelInformation(this.cachedModels);
    }
    const models = await this.fetchModels(settings, token);
    return this.toModelInformation(models);
  }

  async refresh(token?: vscode.CancellationToken): Promise<GatewayModel[]> {
    this.cachedModels = undefined;
    this.cachedAt = 0;
    const settings = await this.getSettings();
    if (!settings.endpoint) {
      this.informationEmitter.fire();
      return [];
    }
    try {
      return await this.fetchModels(settings, token);
    } finally {
      this.informationEmitter.fire();
    }
  }

  async provideLanguageModelChatResponse(
    model: vscode.LanguageModelChatInformation,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const settings = await this.getSettings();
    if (!settings.endpoint) {
      throw new Error('DeepAICode2API ist noch nicht konfiguriert. Öffne die DeepAI-Modelle-Seitenleiste.');
    }
    const gatewayModel = (await this.getAvailableModels(settings, token)).find((candidate) => candidate.id === model.id);
    if (!gatewayModel) {
      throw new Error(`Das Modell "${model.id}" ist im aktuellen Gateway-Katalog nicht verfügbar. Aktualisiere den Modellkatalog.`);
    }
    if (gatewayModel.api === 'openai-responses') {
      await this.sendResponsesRequest(settings, gatewayModel, messages, options, progress, token);
    } else {
      await this.sendChatRequest(settings, gatewayModel, messages, options, progress, token);
    }
  }

  async provideTokenCount(
    _model: vscode.LanguageModelChatInformation,
    text: string | vscode.LanguageModelChatRequestMessage,
    _token: vscode.CancellationToken,
  ): Promise<number> {
    const value = typeof text === 'string'
      ? text
      : text.content.map((part) => part instanceof vscode.LanguageModelTextPart ? part.value : '').join('');
    return Math.ceil(value.length / 4);
  }

  private async getAvailableModels(settings: GatewaySettings, token: vscode.CancellationToken): Promise<GatewayModel[]> {
    if (this.cachedModels && Date.now() - this.cachedAt < cacheDurationMs) {
      return this.cachedModels;
    }
    return this.fetchModels(settings, token);
  }

  private async fetchModels(settings: GatewaySettings, token?: vscode.CancellationToken): Promise<GatewayModel[]> {
    const controller = new AbortController();
    const cancellation = token?.onCancellationRequested(() => controller.abort());
    try {
      const headers: Record<string, string> = {};
      if (settings.apiKey) {
        headers.Authorization = `Bearer ${settings.apiKey}`;
      }
      const response = await fetch(`${settings.endpoint}/v1/models`, {
        headers,
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(await errorMessage(response));
      }
      const models = parseModels(await response.json() as unknown);
      this.cachedModels = models;
      this.cachedAt = Date.now();
      return models;
    } finally {
      cancellation?.dispose();
    }
  }

  private toModelInformation(models: readonly GatewayModel[]): vscode.LanguageModelChatInformation[] {
    return models.map((model) => ({
      id: model.id,
      name: model.name,
      family: model.id,
      version: '1.0.0',
      maxInputTokens: Math.max(1, model.contextWindow - model.maxTokens),
      maxOutputTokens: model.maxTokens,
      detail: model.free ? 'Kostenlos' : model.theosPerRequest ? `${model.theosPerRequest} Theos pro Anfrage` : 'Kosten nicht angegeben',
      tooltip: `${model.name} (${model.id})`,
      capabilities: {
        imageInput: model.input.includes('image'),
        toolCalling: true,
      },
    }));
  }

  private async sendChatRequest(
    settings: GatewaySettings,
    model: GatewayModel,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const requestMessages = toChatMessages(messages, model);
    const tools = toChatTools(options.tools);
    const body: Record<string, unknown> = {
      model: model.id,
      messages: requestMessages,
      stream: true,
      max_tokens: model.maxTokens,
    };
    if (tools.length > 0) {
      body.tools = tools;
      body.tool_choice = options.toolMode === vscode.LanguageModelChatToolMode.Required ? 'required' : 'auto';
    }
    const stream = await this.postStreaming(
      `${settings.endpoint}/v1/chat/completions`,
      settings.apiKey,
      body,
      token,
    );
    const calls = new Map<number, ToolCallAccumulator>();
    try {
      for await (const event of readServerSentEvents(stream.response)) {
        if (event.data === '[DONE]') {
          continue;
        }
        const payload = parseEvent(event.data);
        if (isRecord(payload) && isRecord(payload.error)) {
          throw new Error(typeof payload.error.message === 'string' ? payload.error.message : 'Das Gateway meldete einen Chat-Fehler.');
        }
        if (!isRecord(payload) || !Array.isArray(payload.choices)) {
          continue;
        }
        for (const choice of payload.choices) {
          if (!isRecord(choice) || !isRecord(choice.delta)) {
            continue;
          }
          const delta = choice.delta;
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            progress.report(new vscode.LanguageModelTextPart(delta.content));
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const toolCall of delta.tool_calls) {
              if (!isRecord(toolCall) || typeof toolCall.index !== 'number' || !isRecord(toolCall.function)) {
                continue;
              }
              const accumulator = calls.get(toolCall.index) ?? { callId: '', name: '', arguments: '' };
              if (typeof toolCall.id === 'string') {
                accumulator.callId = toolCall.id;
              }
              if (typeof toolCall.function.name === 'string') {
                accumulator.name += toolCall.function.name;
              }
              if (typeof toolCall.function.arguments === 'string') {
                accumulator.arguments += toolCall.function.arguments;
              }
              calls.set(toolCall.index, accumulator);
            }
          }
        }
      }
    } finally {
      stream.dispose();
    }
    for (const call of calls.values()) {
      reportToolCall(call, progress);
    }
  }

  private async sendResponsesRequest(
    settings: GatewaySettings,
    model: GatewayModel,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const converted = toResponsesInput(messages, model);
    const tools = toResponsesTools(options.tools);
    const body: Record<string, unknown> = {
      model: model.id,
      instructions: converted.instructions,
      input: converted.input,
      stream: true,
      max_output_tokens: model.maxTokens,
    };
    if (tools.length > 0) {
      body.tools = tools;
      body.tool_choice = options.toolMode === vscode.LanguageModelChatToolMode.Required ? 'required' : 'auto';
    }
    const stream = await this.postStreaming(
      `${settings.endpoint}/v1/responses`,
      settings.apiKey,
      body,
      token,
    );
    const calls = new Map<string, ToolCallAccumulator>();
    try {
      for await (const event of readServerSentEvents(stream.response)) {
        if (event.data === '[DONE]') {
          continue;
        }
        const payload = parseEvent(event.data);
        const responseError = isRecord(payload) && isRecord(payload.response) && isRecord(payload.response.error)
          ? payload.response.error
          : undefined;
        if (event.event === 'error' || event.event === 'response.failed' || (isRecord(payload) && isRecord(payload.error))) {
          const error = isRecord(payload) && isRecord(payload.error) && typeof payload.error.message === 'string'
            ? payload.error.message
            : responseError && typeof responseError.message === 'string'
              ? responseError.message
              : 'Das Gateway meldete einen Responses-API-Fehler.';
          throw new Error(error);
        }
        if (!isRecord(payload)) {
          continue;
        }
        if (event.event === 'response.output_text.delta' && typeof payload.delta === 'string') {
          progress.report(new vscode.LanguageModelTextPart(payload.delta));
        } else if (event.event === 'response.output_item.added' && isRecord(payload.item)) {
          addResponsesToolCall(calls, payload.item);
        } else if (event.event === 'response.function_call_arguments.delta') {
          const itemId = typeof payload.item_id === 'string' ? payload.item_id : '';
          const accumulator = calls.get(itemId);
          if (accumulator && typeof payload.delta === 'string') {
            accumulator.arguments += payload.delta;
          }
        } else if (event.event === 'response.function_call_arguments.done') {
          const itemId = typeof payload.item_id === 'string' ? payload.item_id : '';
          const accumulator = calls.get(itemId);
          if (accumulator && typeof payload.arguments === 'string') {
            accumulator.arguments = payload.arguments;
          }
        } else if (event.event === 'response.output_item.done' && isRecord(payload.item)) {
          addResponsesToolCall(calls, payload.item);
        }
      }
    } finally {
      stream.dispose();
    }
    for (const call of calls.values()) {
      reportToolCall(call, progress);
    }
  }

  private async postStreaming(
    url: string,
    apiKey: string,
    body: Record<string, unknown>,
    token: vscode.CancellationToken,
  ): Promise<{ response: Response; dispose: () => void }> {
    const controller = new AbortController();
    const cancellation = token.onCancellationRequested(() => controller.abort());
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(await errorMessage(response));
      }
      return { response, dispose: () => cancellation.dispose() };
    } catch (error) {
      cancellation.dispose();
      throw error;
    }
  }
}

function toChatMessages(messages: readonly vscode.LanguageModelChatRequestMessage[], model: GatewayModel): ChatRequestMessage[] {
  const result: ChatRequestMessage[] = [
    { role: 'system', content: 'You are a helpful assistant.' },
  ];
  for (const message of messages) {
    const role = message.role === vscode.LanguageModelChatMessageRole.User ? 'user' : 'assistant';
    const textParts: ChatContentPart[] = [];
    const toolCalls: ChatToolCall[] = [];
    for (const part of message.content) {
      if (part instanceof vscode.LanguageModelTextPart) {
        textParts.push({ type: 'text', text: part.value });
      } else if (part instanceof vscode.LanguageModelDataPart) {
        if (!model.input.includes('image') || !part.mimeType.startsWith('image/')) {
          throw new Error(`Das Modell "${model.id}" unterstützt diesen Datentyp nicht.`);
        }
        textParts.push({
          type: 'image_url',
          image_url: { url: `data:${part.mimeType};base64,${Buffer.from(part.data).toString('base64')}` },
        });
      } else if (part instanceof vscode.LanguageModelToolCallPart) {
        toolCalls.push({
          id: part.callId,
          type: 'function',
          function: { name: part.name, arguments: JSON.stringify(part.input) },
        });
      } else if (part instanceof vscode.LanguageModelToolResultPart) {
        result.push({
          role: 'tool',
          tool_call_id: part.callId,
          content: stringifyToolResult(part.content),
        });
      } else {
        throw new Error('Die Chat-Anfrage enthält einen nicht unterstützten Inhaltstyp.');
      }
    }
    if (textParts.length > 0 || toolCalls.length > 0) {
      result.push({
        role,
        content: textParts.length > 0 ? textParts : null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
    }
  }
  return result;
}

function toResponsesInput(messages: readonly vscode.LanguageModelChatRequestMessage[], model: GatewayModel): {
  instructions: string;
  input: ResponsesInputItem[];
} {
  const input: ResponsesInputItem[] = [];
  for (const message of messages) {
    const role = message.role === vscode.LanguageModelChatMessageRole.User ? 'user' : 'assistant';
    const content: ResponsesContentPart[] = [];
    const messageItems: ResponsesInputItem[] = [];
    for (const part of message.content) {
      if (part instanceof vscode.LanguageModelTextPart) {
        content.push({ type: 'input_text', text: part.value });
      } else if (part instanceof vscode.LanguageModelDataPart) {
        if (!model.input.includes('image') || !part.mimeType.startsWith('image/')) {
          throw new Error(`Das Modell "${model.id}" unterstützt diesen Datentyp nicht.`);
        }
        content.push({
          type: 'input_image',
          image_url: `data:${part.mimeType};base64,${Buffer.from(part.data).toString('base64')}`,
        });
      } else if (part instanceof vscode.LanguageModelToolCallPart) {
        messageItems.push({
          type: 'function_call',
          call_id: part.callId,
          name: part.name,
          arguments: JSON.stringify(part.input),
        });
      } else if (part instanceof vscode.LanguageModelToolResultPart) {
        messageItems.push({
          type: 'function_call_output',
          call_id: part.callId,
          output: stringifyToolResult(part.content),
        });
      } else {
        throw new Error('Die Chat-Anfrage enthält einen nicht unterstützten Inhaltstyp.');
      }
    }
    if (content.length > 0) {
      messageItems.unshift({ role, content });
    }
    input.push(...messageItems);
  }
  return {
    instructions: 'You are a helpful assistant.',
    input,
  };
}

function toChatTools(tools: readonly vscode.LanguageModelChatTool[] | undefined): Record<string, unknown>[] {
  return (tools ?? []).map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema ?? { type: 'object', properties: {} },
    },
  }));
}

function toResponsesTools(tools: readonly vscode.LanguageModelChatTool[] | undefined): Record<string, unknown>[] {
  return (tools ?? []).map((tool) => ({
    type: 'function',
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema ?? { type: 'object', properties: {} },
    strict: false,
  }));
}

function stringifyToolResult(content: readonly unknown[]): string {
  return content.map((part) => {
    if (part instanceof vscode.LanguageModelTextPart) {
      return part.value;
    }
    if (part instanceof vscode.LanguageModelDataPart) {
      throw new Error(`Bilddaten in Tool-Ergebnissen (${part.mimeType}) werden von der Gateway-API nicht unterstützt.`);
    }
    const serialized = JSON.stringify(part);
    if (serialized === undefined) {
      throw new Error('Das Tool-Ergebnis enthält einen nicht serialisierbaren Inhalt.');
    }
    return serialized;
  }).join('\n');
}

function addResponsesToolCall(calls: Map<string, ToolCallAccumulator>, item: Record<string, unknown>): void {
  if (item.type !== 'function_call') {
    return;
  }
  const itemId = typeof item.id === 'string' ? item.id : '';
  if (!itemId) {
    return;
  }
  const current = calls.get(itemId) ?? { callId: '', name: '', arguments: '' };
  if (typeof item.call_id === 'string') {
    current.callId = item.call_id;
  }
  if (typeof item.name === 'string') {
    current.name = item.name;
  }
  if (typeof item.arguments === 'string') {
    current.arguments = item.arguments;
  }
  calls.set(itemId, current);
}

function reportToolCall(call: ToolCallAccumulator, progress: vscode.Progress<vscode.LanguageModelResponsePart>): void {
  if (!call.callId || !call.name) {
    throw new Error('Das Gateway hat einen unvollständigen Tool-Aufruf geliefert.');
  }
  let input: unknown;
  try {
    input = JSON.parse(call.arguments || '{}') as unknown;
  } catch {
    throw new Error(`Das Gateway hat ungültige Argumente für das Tool "${call.name}" geliefert.`);
  }
  if (!isRecord(input)) {
    throw new Error(`Die Argumente für das Tool "${call.name}" sind kein JSON-Objekt.`);
  }
  progress.report(new vscode.LanguageModelToolCallPart(call.callId, call.name, input));
}

function parseEvent(data: string): unknown {
  try {
    return JSON.parse(data) as unknown;
  } catch {
    throw new Error('Das Gateway hat ein ungültiges Streaming-Event geliefert.');
  }
}
