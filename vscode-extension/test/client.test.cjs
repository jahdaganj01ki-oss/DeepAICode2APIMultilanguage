const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeEndpoint, parseModels, readServerSentEvents } = require('../out/client.js');

test('normalizes a gateway root URL without accepting credentials or URL fragments', () => {
  assert.equal(normalizeEndpoint(' http://127.0.0.1:10087/ '), 'http://127.0.0.1:10087');
  assert.throws(() => normalizeEndpoint('file:///tmp/gateway'), /http:\/\/ oder https:\/\//);
  assert.throws(() => normalizeEndpoint('https://user:pass@gateway.example'), /keine Zugangsdaten/);
});

test('maps gateway model metadata to a normalized catalog entry', () => {
  const [model] = parseModels({
    data: [{
      id: 'vision-model',
      deepai: {
        name: 'Vision Model',
        context_window: 64000,
        max_tokens: 8000,
        input: ['text', 'image'],
        api: 'openai-responses',
        free: false,
        theos_per_request: '3',
      },
    }],
  });
  assert.deepEqual(model, {
    id: 'vision-model',
    name: 'Vision Model',
    contextWindow: 64000,
    maxTokens: 8000,
    input: ['text', 'image'],
    api: 'openai-responses',
    free: false,
    theosPerRequest: '3',
  });
  assert.throws(() => parseModels({}), /keine gültige Modellliste/);
});

test('parses event-stream frames with CRLF and chunk boundaries', async () => {
  const chunks = [
    'event: response.output_text.delta\r',
    '\ndata: {"delta":"Hallo"}\r\n\r\ndata: [DONE]\r\n\r\n',
  ];
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk));
      }
      controller.close();
    },
  });
  const events = [];
  for await (const event of readServerSentEvents(new Response(body))) {
    events.push(event);
  }
  assert.deepEqual(events, [
    { event: 'response.output_text.delta', data: '{"delta":"Hallo"}' },
    { event: 'message', data: '[DONE]' },
  ]);
});
