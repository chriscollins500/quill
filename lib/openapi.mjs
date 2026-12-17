import { routes } from './automation.mjs';

const text = { type: 'string' };
const strings = { type: 'array', items: text };
const object = { type: 'object' };
const card = { $ref: '#/components/schemas/Card' };
const report = { valid: { type: 'boolean' }, errors: strings, warnings: strings };
const record = properties => ({ type: 'object', properties, required: Object.keys(properties) });
const count = { type: 'integer', minimum: 0 };
const issue = record({
  path: { type: 'array', items: { anyOf: [text, count] } },
  label: text, kind: text, start: count, end: count, original: text, message: text, replacements: strings,
});
const json = schema => ({ 'application/json': { schema } });
const responses = {
  schema: record({ schema: object, template: card, formats: strings, exchange: text }),
  tools: record({ routes: { type: 'array', items: object } }),
  'openapi.json': object,
  validate: record(report),
  inspect: record({ ...report, card, hasPortrait: { type: 'boolean' }, fileCount: count,
    upgrade: record({label: text, legacy: {type:'boolean'}, changes: strings, warnings: strings}) }),
  proofread: record({
    issues: { type: 'array', items: issue, maxItems: 100 },
    checked: count, truncated: { type: 'boolean' },
  }),
  export: { anyOf: [
    record({ output: text, size: { type: 'integer' }, sha256: text, format: text, warnings: strings }),
    card, record({ spec: { const: 'chara_card_v2' }, spec_version: { const: '2.0' }, data: object }),
  ] },
};
responses.inspect.properties.backyard = record({
  portraits: strings,
  scenarios: { type:'array', items:record({ title:text, messages:count, swipes:count, background:{type:'boolean'}, mayReorder:{type:'boolean'} }) },
});
const edited = record({ ...report, card, hasPortrait: { type: 'boolean' }, fileCount: { type: 'integer' } });

function operation({ path, method, description, inputSchema }) {
  const action = path.split('/').at(-1);
  const success = { description: 'Success', content: json(responses[action] ?? edited) };
  const result = {
    operationId: 'card_' + action.replace('.json', ''),
    description,
    responses: { 200: success, default: { description: 'Request failed', content: json(record({ error: text })) } },
  };
  if (method === 'POST') {
    const schema = structuredClone(inputSchema);
    if (schema.properties.input) {
      schema.oneOf = ['card', 'input', 'data'].filter(key => schema.properties[key]).map(key => ({ required: [key] }));
      schema.dependentRequired = { sourceBase64: ['input'] };
    }
    if (schema.properties.data) {
      schema.properties.data = { ...globalThis.Cards.schema.properties.data, required: ['name'] };
    }
    if (action === 'export') {
      schema.not = { required: ['portrait', 'portraitBase64'] };
      schema.if = { anyOf: [{ required: ['portrait'] }, { required: ['portraitBase64'] }] };
      schema.then = { properties: { format: { enum: ['png', 'charx', 'byaf', 'stbyaf'] } } };
      success.description = 'With output, returns a receipt. Otherwise returns the card in the requested format.';
      Object.assign(success.content, { 'image/png': {}, 'application/zip': {} });
      success.headers = { 'X-Card-SHA256': { description: 'SHA-256 for direct downloads', schema: text } };
    }
    result.requestBody = { required: true, content: json(schema) };
  }
  return [path, { [method.toLowerCase()]: result }];
}

export const openapi = {
  openapi: '3.2.1',
  info: { title: 'Quill Character Studio', version: '1.10.0' },
  security: [{ localToken: [] }],
  components: {
    securitySchemes: { localToken: { type: 'http', scheme: 'bearer' } },
    schemas: { Card: globalThis.Cards.schema },
  },
  paths: Object.fromEntries([
    ...routes,
    { method: 'GET', path: '/api/v1/tools', description: 'List REST operations and input schemas.' },
    { method: 'GET', path: '/api/v1/openapi.json', description: 'Get this OpenAPI document.' },
  ].map(operation)),
};
