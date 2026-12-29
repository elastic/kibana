/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { BearerAuth } from '../../auth_types/bearer';
import { RecordedFutureConnector } from './recorded_future';
import {
  ctx,
  describeLeanCases,
  httpError,
  mockClient,
  ok,
  parse,
  run,
  runAs,
  sandboxCtx,
  SANDBOX_US,
} from './test_helpers';

const SANDBOX_ACTIONS = [
  'sandboxSubmitFile',
  'sandboxSubmitUrl',
  'sandboxGetSample',
  'sandboxGetOverviewReport',
  'sandboxGetDynamicReport',
  'sandboxGetStaticReport',
  'sandboxSearchSamples',
  'sandboxListSamples',
];

/** The full URL, query string included, of the first Sandbox GET. */
const sentSandboxGetUrl = (): string => {
  const [url, config] = mockClient.get.mock.calls[0];
  return axios.getUri({ url, params: config.params });
};

/** The multipart form of the first Sandbox POST. */
const sentForm = (): FormData => mockClient.post.mock.calls[0][1];

const b64 = (text: string) => Buffer.from(text).toString('base64');

describe('Sandbox credential', () => {
  it.each(SANDBOX_ACTIONS)(
    '%s fails before any request on a connector set up with the API token',
    async (name) => {
      const action = RecordedFutureConnector.actions[name];
      await expect(action.handler(ctx, {})).rejects.toThrow(
        `Recorded Future ${name}: this action needs a Recorded Future connector set up with the Sandbox API key; this connector uses the API token (X-RFToken).`
      );
      expect(mockClient.get).not.toHaveBeenCalled();
      expect(mockClient.post).not.toHaveBeenCalled();
    }
  );

  it('fails a platform action before any request on a connector set up with the Sandbox API key', async () => {
    await expect(
      runAs(sandboxCtx, 'enrichIndicator', { type: 'ip', id: '8.8.8.8' })
    ).rejects.toThrow(
      'Recorded Future enrichIndicator: this action needs a Recorded Future connector set up with the API token (X-RFToken); this connector uses the Sandbox API key.'
    );
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('sends the Sandbox key as a Bearer token and never the X-RFToken header', async () => {
    const sent: InternalAxiosRequestConfig[] = [];
    const client = axios.create({
      adapter: async (config) => {
        sent.push(config);
        return { data: { id: 's1' }, status: 200, statusText: 'OK', headers: {}, config };
      },
    });
    await BearerAuth.configure({} as never, client, { token: 'sandbox-key' });

    await runAs({ ...sandboxCtx, client } as ActionContext, 'sandboxGetSample', {
      sampleId: 's1',
    });

    const headers = sent[0].headers.toJSON();
    expect(headers.Authorization).toBe('Bearer sandbox-key');
    expect(headers).not.toHaveProperty('X-RFToken');
  });
});

describe('sandboxSubmitFile', () => {
  it('uploads the decoded file with the analysis options in _json and returns the pending sample', async () => {
    const sample = { id: '251219-abc', status: 'pending', kind: 'file', filename: 'test.pdf' };
    mockClient.post.mockResolvedValue(ok(sample));

    const result = await runAs(sandboxCtx, 'sandboxSubmitFile', {
      file: b64('%PDF-1.4 harmless'),
      fileName: 'test.pdf',
      password: 'infected',
      userTags: ['case-1234'],
      analysisTimeout: 300,
      network: 'vpn',
      geolocation: 'de',
    });

    expect(result).toEqual(sample);
    expect(mockClient.post).toHaveBeenCalledWith(`${SANDBOX_US}/samples`, expect.any(FormData));
    const file = sentForm().get('file') as File;
    expect(file.name).toBe('test.pdf');
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('%PDF-1.4 harmless');
    expect(sentForm().get('_json')).toBe(
      '{"kind":"file","password":"infected","user_tags":["case-1234"],"defaults":{"timeout":300,"network":"vpn","geolocation":"de"}}'
    );
  });

  it('names the file sample and sends only kind when no option is given', async () => {
    mockClient.post.mockResolvedValue(ok({ id: 's2', status: 'pending' }));

    await runAs(sandboxCtx, 'sandboxSubmitFile', { file: b64('x') });

    expect((sentForm().get('file') as File).name).toBe('sample');
    expect(sentForm().get('_json')).toBe('{"kind":"file"}');
  });

  it('throws the vendor error with its status', async () => {
    mockClient.post.mockRejectedValue(httpError(400, { error: 'BAD_REQUEST' }));

    await expect(runAs(sandboxCtx, 'sandboxSubmitFile', { file: b64('x') })).rejects.toMatchObject({
      response: { status: 400 },
    });
  });

  it('refuses a file above 32 MB once decoded', () => {
    const tooLarge = Buffer.alloc(32 * 1024 * 1024 + 1).toString('base64');
    const result = parse('sandboxSubmitFile', { file: tooLarge });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe(
      'sandboxSubmitFile file must not exceed 32 MB once decoded'
    );
  });

  it('accepts a file of exactly 32 MB', () => {
    const atLimit = Buffer.alloc(32 * 1024 * 1024).toString('base64');
    expect(parse('sandboxSubmitFile', { file: atLimit }).success).toBe(true);
  });

  it.each([
    ['unpadded', 'eA'],
    ['URL-safe', '-_8='],
    ['whitespace-laced', 'eA= '],
  ])('refuses %s base64', (_kind, file) => {
    const result = parse('sandboxSubmitFile', { file });
    expect(result.error?.issues[0].message).toBe(
      'sandboxSubmitFile file must be standard base64 with padding'
    );
  });

  it('refuses user tags above 1 KB together and accepts exactly 1 KB', () => {
    const over = parse('sandboxSubmitFile', {
      file: b64('x'),
      userTags: ['a'.repeat(1000), 'b'.repeat(25)],
    });
    expect(over.error?.issues[0].message).toBe(
      'sandboxSubmitFile userTags must take at most 1 KB together'
    );
    expect(
      parse('sandboxSubmitFile', { file: b64('x'), userTags: ['a'.repeat(1000), 'b'.repeat(24)] })
        .success
    ).toBe(true);
  });

  it('refuses network vpn without geolocation', () => {
    const result = parse('sandboxSubmitFile', { file: b64('x'), network: 'vpn' });
    expect(result.error?.issues[0].message).toBe(
      'sandboxSubmitFile needs geolocation when network is vpn'
    );
  });
});

describe('sandboxSubmitUrl', () => {
  it('submits the URL as kind url in _json only and returns the pending sample', async () => {
    const sample = { id: 's3', status: 'pending', kind: 'url', url: 'https://example.com' };
    mockClient.post.mockResolvedValue(ok(sample));

    const result = await runAs(sandboxCtx, 'sandboxSubmitUrl', {
      url: 'https://example.com',
    });

    expect(result).toEqual(sample);
    expect(mockClient.post).toHaveBeenCalledWith(`${SANDBOX_US}/samples`, expect.any(FormData));
    expect([...sentForm().keys()]).toEqual(['_json']);
    expect(sentForm().get('_json')).toBe('{"kind":"url","url":"https://example.com"}');
  });

  it('sends kind fetch with the target file name', async () => {
    mockClient.post.mockResolvedValue(ok({ id: 's4' }));

    await runAs(sandboxCtx, 'sandboxSubmitUrl', {
      url: 'http://example.com/a.exe',
      kind: 'fetch',
      target: 'a.exe',
    });

    expect(sentForm().get('_json')).toBe(
      '{"kind":"fetch","url":"http://example.com/a.exe","target":"a.exe"}'
    );
  });
});

describe('Sandbox submissions', () => {
  it.each([
    ['sandboxSubmitFile', { file: b64('x') }],
    ['sandboxSubmitUrl', { url: 'https://example.com' }],
  ])('%s sends a new submission on every repeat call', async (name, input) => {
    mockClient.post
      .mockResolvedValueOnce(ok({ id: 'first', status: 'pending' }))
      .mockResolvedValueOnce(ok({ id: 'second', status: 'pending' }));

    await expect(runAs(sandboxCtx, name, input)).resolves.toEqual({
      id: 'first',
      status: 'pending',
    });
    await expect(runAs(sandboxCtx, name, input)).resolves.toEqual({
      id: 'second',
      status: 'pending',
    });
    expect(mockClient.post).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['sandboxSubmitFile', { file: b64('x'), interactive: true }],
    ['sandboxSubmitUrl', { url: 'https://example.com', interactive: true }],
  ])('%s refuses interactive, which would hold the analysis before the reports', (name, input) => {
    expect(parse(name, input).error?.issues).toEqual([
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['interactive'] }),
    ]);
  });
});

describeLeanCases('sandboxSubmitUrl', [
  { input: { url: 'https://example.com' }, valid: true },
  { input: { url: 'ftp://example.com/a' }, valid: false },
  { input: { url: 'not a url' }, valid: false },
  { input: { url: 'https://example.com', kind: 'import' }, valid: false },
  { input: { url: 'https://example.com', analysisTimeout: 3600 }, valid: true },
  { input: { url: 'https://example.com', analysisTimeout: 3601 }, valid: false },
  { input: { url: 'https://example.com', network: 'vpn' }, valid: false },
  { input: { url: 'https://example.com', profile: 'win10' }, valid: false },
]);

describe('Sandbox reads', () => {
  it('gets a sample by its URL-encoded id on the region host', async () => {
    const sample = { id: '251219-tg9s9sfwst', status: 'reported', tasks: [{ id: 'behavioral1' }] };
    mockClient.get.mockResolvedValue(ok(sample));

    const result = await runAs(sandboxCtx, 'sandboxGetSample', { sampleId: '251219-tg9s9sfwst' });

    expect(result).toEqual(sample);
    expect(mockClient.get).toHaveBeenCalledWith(`${SANDBOX_US}/samples/251219-tg9s9sfwst`);
  });

  it('uses the global host when the connector has no stored region', async () => {
    mockClient.get.mockResolvedValue(ok({ id: 's1' }));

    await runAs({ ...sandboxCtx, config: {} } as ActionContext, 'sandboxGetSample', {
      sampleId: 's1',
    });

    expect(mockClient.get).toHaveBeenCalledWith(
      'https://sandbox.recordedfuture.com/api/v0/samples/s1'
    );
  });

  it.each([
    ['sandboxGetOverviewReport', { sampleId: 'a/b' }, '/samples/a%2Fb/overview.json'],
    ['sandboxGetStaticReport', { sampleId: 's1' }, '/samples/s1/reports/static'],
    [
      'sandboxGetDynamicReport',
      { sampleId: 's1', taskId: 'behavioral1' },
      '/samples/s1/behavioral1/report_triage.json',
    ],
  ])('%s returns the whole report from %p', async (name, input, path) => {
    const report = { version: '0.3.0', signatures: [{ name: 'x' }], extracted: [] };
    mockClient.get.mockResolvedValue(ok(report));

    await expect(runAs(sandboxCtx, name, input)).resolves.toEqual(report);
    expect(mockClient.get).toHaveBeenCalledWith(`${SANDBOX_US}${path}`);
  });

  it('throws a 404 for an unknown sample, never an empty report', async () => {
    mockClient.get.mockRejectedValue(httpError(404, { error: 'NOT_FOUND' }));

    await expect(
      runAs(sandboxCtx, 'sandboxGetOverviewReport', { sampleId: 'missing' })
    ).rejects.toMatchObject({ response: { status: 404 } });
  });

  it('throws the platform error unchanged when the dynamic report is over the Kibana response limit', async () => {
    const sizeError = Object.assign(new Error('maxContentLength size of 1048576 exceeded'), {
      code: 'ERR_BAD_RESPONSE',
    });
    mockClient.get.mockRejectedValue(sizeError);

    await expect(
      runAs(sandboxCtx, 'sandboxGetDynamicReport', { sampleId: 's1', taskId: 'behavioral1' })
    ).rejects.toBe(sizeError);
  });

  it('builds the host from the configured region', async () => {
    mockClient.get.mockResolvedValue(ok({}));
    const apj = { ...sandboxCtx, config: { sandboxRegion: 'apj' } } as ActionContext;

    await runAs(apj, 'sandboxGetSample', { sampleId: 's1' });

    expect(mockClient.get.mock.calls[0][0]).toBe(
      'https://apj-sandbox.recordedfuture.com/api/v0/samples/s1'
    );
  });
});

describe('sandboxSearchSamples and sandboxListSamples', () => {
  it('sends the query and the paging cursor and returns the page with next', async () => {
    const page = { data: [{ id: 's1' }], next: 'cursor-2' };
    mockClient.get.mockResolvedValue(ok(page));

    const result = await runAs(sandboxCtx, 'sandboxSearchSamples', {
      query: 'family:emotet AND from:2026-01-01',
      limit: 200,
      offset: 'cursor-1',
    });

    expect(result).toEqual(page);
    expect(sentSandboxGetUrl()).toBe(
      `${SANDBOX_US}/search?query=family:emotet+AND+from:2026-01-01&limit=200&offset=cursor-1`
    );
  });

  it('lists one subset of samples', async () => {
    mockClient.get.mockResolvedValue(ok({ data: [] }));

    await runAs(sandboxCtx, 'sandboxListSamples', { subset: 'org', limit: 10 });

    expect(sentSandboxGetUrl()).toBe(`${SANDBOX_US}/samples?subset=org&limit=10`);
  });
});

describeLeanCases('sandboxSearchSamples', [
  { input: { query: 'sha256:abc' }, valid: true },
  { input: { query: '   ' }, valid: false },
  { input: { query: 'x', limit: 201 }, valid: false },
  { input: { query: 'x', limit: 0 }, valid: false },
]);

describeLeanCases('sandboxListSamples', [
  { input: {}, valid: true },
  { input: { subset: 'public', limit: 200 }, valid: true },
  { input: { subset: 'everyone' }, valid: false },
]);

describeLeanCases('sandboxGetDynamicReport', [
  { input: { sampleId: 's1', taskId: 'behavioral1' }, valid: true },
  { input: { sampleId: 's1' }, valid: false },
  { input: { sampleId: '..', taskId: 'behavioral1' }, valid: false },
]);

describe('test connection with the Sandbox API key', () => {
  it('lists one sample on the region host', async () => {
    mockClient.get.mockResolvedValue(ok({ data: [] }));

    await expect(RecordedFutureConnector.test?.handler(sandboxCtx)).resolves.toEqual({
      message: 'Connected to the Recorded Future Sandbox',
    });
    expect(sentSandboxGetUrl()).toBe(`${SANDBOX_US}/samples?limit=1`);
    expect(mockClient.post).not.toHaveBeenCalled();
  });
});

it('keeps the platform actions on the API token connector', async () => {
  mockClient.post.mockResolvedValue(ok([]));
  await run('searchLists', {});
  expect(mockClient.post).toHaveBeenCalledTimes(1);
});
