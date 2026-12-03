export interface GatewaySettings {
  endpoint: string;
  apiKey: string;
}

export interface GatewayModel {
  id: string;
  name: string;
  contextWindow: number;
  maxTokens: number;
  input: string[];
  api: string;
  free: boolean;
  theosPerRequest: string;
}

export interface ServerSentEvent {
  event: string;
  data: string;
}

export function normalizeEndpoint(value: string): string {
  const endpoint = value.trim();
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('Bitte eine gültige Gateway-URL eingeben.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Die Gateway-URL muss mit http:// oder https:// beginnen.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Die Gateway-URL darf keine Zugangsdaten, Query oder Fragmente enthalten.');
  }
  return url.toString().replace(/\/+$/, '');
}

export function parseModels(payload: unknown): GatewayModel[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error('Die Gateway-Antwort enthält keine gültige Modellliste.');
  }
  return payload.data.flatMap((item): GatewayModel[] => {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id.length === 0) {
      return [];
    }
    const metadata = isRecord(item.deepai) ? item.deepai : {};
    const input = Array.isArray(metadata.input)
      ? metadata.input.filter((value): value is string => typeof value === 'string')
      : ['text'];
    const contextWindow = positiveInteger(metadata.context_window, 4096);
    const maxTokens = positiveInteger(metadata.max_tokens, 1024);
    return [{
      id: item.id,
      name: typeof metadata.name === 'string' && metadata.name.length > 0 ? metadata.name : item.id,
      contextWindow,
      maxTokens,
      input,
      api: typeof metadata.api === 'string' ? metadata.api : '',
      free: metadata.free === true,
      theosPerRequest: typeof metadata.theos_per_request === 'string' ? metadata.theos_per_request : '',
    }];
  });
}

export async function* readServerSentEvents(response: Response): AsyncGenerator<ServerSentEvent> {
  if (!response.body) {
    throw new Error('Das Gateway hat keinen Streaming-Response-Body geliefert.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      buffer = buffer.replace(/\r\n/g, '\n');
      let separator = buffer.indexOf('\n\n');
      while (separator !== -1) {
        const frame = buffer.slice(0, separator).replace(/\r/g, '');
        buffer = buffer.slice(separator + 2);
        const parsed = parseEventFrame(frame);
        if (parsed) {
          yield parsed;
        }
        separator = buffer.indexOf('\n\n');
      }
      if (done) {
        const parsed = parseEventFrame(buffer.replace(/\r/g, ''));
        if (parsed) {
          yield parsed;
        }
        return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function errorMessage(response: Response): Promise<string> {
  const body = await response.text();
  if (body.length === 0) {
    return `Gateway-Fehler HTTP ${response.status}.`;
  }
  try {
    const payload: unknown = JSON.parse(body);
    if (isRecord(payload) && isRecord(payload.error) && typeof payload.error.message === 'string') {
      return `Gateway-Fehler HTTP ${response.status}: ${payload.error.message}`;
    }
  } catch {
    return `Gateway-Fehler HTTP ${response.status}: ${body.slice(0, 1000)}`;
  }
  return `Gateway-Fehler HTTP ${response.status}: ${body.slice(0, 1000)}`;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEventFrame(frame: string): ServerSentEvent | undefined {
  let event = 'message';
  const data: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trimStart();
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).trimStart());
    }
  }
  return data.length > 0 ? { event, data: data.join('\n') } : undefined;
}

function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}
