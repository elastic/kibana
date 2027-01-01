/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import path from 'path';
import { createEmulatorFetch } from '../../../emulator/fetch/create_emulator_fetch';
import { convertCheckPointDocgen } from './convert_checkpoint_docgen';

// An excerpt of Check Point's data/v2.2.1/dynamic/apis.json and examples.json: login and add-host,
// with their objects trimmed to a few fields.
const readFixture = (file: string): unknown =>
  JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', file), 'utf8'));

const apis = readFixture('apis.json');
const examples = readFixture('examples.json');

const PACKAGE = 'com.checkpoint.management.web_api.core.handler';
const LOGIN_REQUEST = `${PACKAGE}.commands.session.login.v1_9.WebApiLoginRequest`;
const HOST_REQUEST = `${PACKAGE}.objects.network_objects.host.HostRequestNew`;
const HOST_REPLY = `${PACKAGE}.objects.network_objects.host.HostReply`;
const FAILURE =
  'com.checkpoint.management.web_api_is.core.handler.base.reply.validation.ApiValidationErrorReply';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

interface Operation {
  readonly operationId: string;
  readonly summary?: string;
  readonly security: unknown[];
  readonly requestBody: {
    readonly content: Record<string, { schema: unknown; examples?: Record<string, unknown> }>;
  };
  readonly responses: Record<
    string,
    { content: Record<string, { schema: unknown; examples?: Record<string, unknown> }> }
  >;
}

const document = convertCheckPointDocgen({ apis, examples });
const paths = document.paths as Record<string, { post: Operation }>;
const schemas = (document.components as { schemas: Record<string, Record<string, unknown>> })
  .schemas;

describe('convertCheckPointDocgen', () => {
  it('describes the API version the reference documents, served from any management server', () => {
    expect(document).toMatchObject({
      openapi: '3.1.0',
      info: { title: 'Check Point Management API', version: 'v2.2.1' },
      servers: [{ url: 'https://{host}' }],
    });
  });

  it('makes each command a POST under /web_api', () => {
    expect(Object.keys(paths)).toEqual(['/web_api/login', '/web_api/add-host']);
    const { post } = paths['/web_api/add-host'];
    expect(post.operationId).toBe('add-host');
    expect(post.summary).toBe(
      'Create new object. The object’s name must be unique — see show-objects.'
    );
    expect(post.requestBody.content['application/json'].schema).toEqual(ref(HOST_REQUEST));
  });

  it('takes the session id in X-chkp-sid on every command but login', () => {
    expect(document.components).toMatchObject({
      securitySchemes: { CheckPointSession: { type: 'apiKey', in: 'header', name: 'X-chkp-sid' } },
    });
    expect(paths['/web_api/add-host'].post.security).toEqual([{ CheckPointSession: [] }]);
    expect(paths['/web_api/login'].post.security).toEqual([]);
  });

  it('answers with the success object, and the failure object at each failure status', () => {
    const { responses } = paths['/web_api/add-host'].post;
    expect(Object.keys(responses)).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
      '409',
      '429',
      '500',
      '501',
    ]);
    expect(responses['200'].content['application/json'].schema).toEqual(ref(HOST_REPLY));
    expect(responses['409'].content['application/json'].schema).toEqual(ref(FAILURE));
  });

  it('converts field types, lists, enums and defaults', () => {
    const { properties } = schemas[HOST_REQUEST] as { properties: Record<string, unknown> };
    expect(properties.groups).toMatchObject({
      anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    });
    expect(properties.color).toMatchObject({
      type: 'string',
      enum: ['black', 'blue', 'red'],
      default: 'black',
    });
    expect(properties['set-if-exists']).toMatchObject({ type: 'boolean', default: false });
  });

  it('leaves out defaults that are prose', () => {
    const converted = convertCheckPointDocgen({
      apis: withField({
        name: 'access',
        types: [{ name: 'boolean' }],
        'default-value': 'Depends on the policy package',
      }),
      examples,
    });
    const { properties } = (
      converted.components as typeof document.components & {
        schemas: Record<string, { properties: Record<string, unknown> }>;
      }
    ).schemas[HOST_REQUEST];
    expect(properties.access).toEqual({ type: 'boolean' });
  });

  it('references objects the reference describes, and takes any object for one it does not', () => {
    const { properties } = schemas[HOST_REQUEST] as { properties: Record<string, unknown> };
    // The excerpt leaves out the interface object.
    expect(properties.interfaces).toMatchObject({
      anyOf: [{ type: 'object' }, { type: 'array', items: { type: 'object' } }],
    });
    expect(
      (
        schemas[`${PACKAGE}.commands.session.login.WebApiLoginReply`] as {
          properties: Record<string, unknown>;
        }
      ).properties['last-login-was-at']
    ).toMatchObject(ref('com.checkpoint.management.web_api_is.common.objects.ApiDateReply'));
    expect(schemas['java.lang.Object']).toEqual({ type: 'object' });
  });

  it('requires a field or one of its alternatives, and closes request objects', () => {
    expect(schemas[HOST_REQUEST]).toMatchObject({
      required: ['name'],
      anyOf: [
        { required: ['ip-address'] },
        { required: ['ipv4-address'] },
        { required: ['ipv6-address'] },
      ],
      additionalProperties: false,
    });
    expect(Object.keys(schemas[HOST_REQUEST].properties as object)).toEqual(
      expect.arrayContaining(['ipv4-address', 'ipv6-address'])
    );
    expect(schemas[LOGIN_REQUEST]).toMatchObject({
      required: ['user'],
      anyOf: [{ required: ['password'] }, { required: ['api-key'] }],
    });
    // Replies don't say which fields they always have, and take fields a newer server adds.
    expect(schemas[HOST_REPLY]).not.toHaveProperty('required');
    expect(schemas[HOST_REPLY]).not.toHaveProperty('additionalProperties');
  });

  it('accepts a required field by any of its aliases', () => {
    const converted = convertCheckPointDocgen({
      apis: withField({
        name: 'host',
        types: [{ name: 'string' }],
        aliases: ['server'],
        required: true,
        'field-in-request': true,
      }),
      examples,
    });
    const schema = (converted.components as { schemas: Record<string, Record<string, unknown>> })
      .schemas[HOST_REQUEST];
    expect(schema.allOf).toEqual([
      {
        anyOf: [
          { required: ['ip-address'] },
          { required: ['ipv4-address'] },
          { required: ['ipv6-address'] },
        ],
      },
      { anyOf: [{ required: ['host'] }, { required: ['server'] }] },
    ]);
    expect(schema.properties).toMatchObject({
      host: { type: 'string' },
      server: { type: 'string' },
    });
  });

  it('adds the examples that are JSON, by their titles', () => {
    const { post } = paths['/web_api/add-host'];
    expect(Object.keys(post.requestBody.content['application/json'].examples ?? {})).toEqual([
      'add-host',
    ]);
    expect(post.responses['200'].content['application/json'].examples?.['add-host']).toMatchObject({
      value: { name: 'New Host 4', 'ipv4-address': '192.0.2.1' },
    });
    expect(paths['/web_api/login'].post.requestBody.content['application/json'].examples).toEqual({
      'login with API key': { value: { 'api-key': 'FFl8+KF1AJ2Tisac6d0K+w==' } },
    });
  });

  it('serves the commands in the emulator, checking the request body', async () => {
    const { fetch } = createEmulatorFetch({ specs: [document] });
    const post = (command: string, body: unknown) =>
      fetch(`https://management.example.com/web_api/${command}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-chkp-sid': 'session' },
        body: JSON.stringify(body),
      });

    expect((await post('add-host', { name: 'h', 'ipv4-address': '192.0.2.1' })).status).toBe(200);
    expect((await post('add-host', { name: 'h' })).status).not.toBe(200);
    expect(
      (await post('add-host', { name: 'h', 'ip-address': '192.0.2.1', ip: 'x' })).status
    ).not.toBe(200);
  });

  it('fails for a document that is not a Check Point reference', () => {
    expect(() => convertCheckPointDocgen({ apis: { openapi: '3.0.0' }, examples })).toThrow(
      /Not a Check Point API reference \(apis.json\)/
    );
    expect(() => convertCheckPointDocgen({ apis, examples: [] })).toThrow(/examples.json/);
  });
});

/** The fixture with one more field in add-host's request object. */
function withField(field: Record<string, unknown>): unknown {
  const copy = structuredClone(apis) as {
    objects: Array<{ name: string; fields: unknown[] }>;
  };
  copy.objects
    .find(({ name }) => name === HOST_REQUEST)
    ?.fields.push({
      description: '',
      deprecated: false,
      ...field,
    });
  return copy;
}
