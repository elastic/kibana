/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError, AxiosHeaders } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { getConnectorSpec } from '../../..';
import { Vmray } from './vmray';
import {
  AddTagInputSchema,
  GetSampleByHashInputSchema,
  ListAnalysesInputSchema,
  RemoveTagInputSchema,
  SubmitSampleInputSchema,
} from './types';

const REST = 'https://vmray.example.com/rest';
const ACCEPT = { headers: { Accept: 'application/json' } };

const vendorError = (status: number, errorMsg?: string): AxiosError => {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST',
    config,
    undefined,
    {
      status,
      statusText: '',
      headers: {},
      config,
      data: errorMsg === undefined ? '' : { result: 'error', error_msg: errorMsg },
    }
  );
};

describe('VMRay', () => {
  const mockClient = { get: jest.fn(), post: jest.fn(), delete: jest.fn() };
  const ctx = {
    client: mockClient,
    // A trailing slash on the configured URL is not part of the request URL.
    config: { url: 'https://vmray.example.com/' },
    log: { debug: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;

  const run = (action: keyof typeof Vmray.actions, input: unknown) =>
    Vmray.actions[action].handler(ctx, Vmray.actions[action].input.parse(input));

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('is registered with both features and the API key auth type', () => {
    expect(getConnectorSpec('.vmray')).toBe(Vmray);
    expect(Vmray.metadata.supportedFeatureIds).toEqual(['workflows', 'agentBuilder']);
    expect(Vmray.auth?.types).toEqual([
      expect.objectContaining({ type: 'api_key_header_with_tls' }),
    ]);
    expect(Vmray.test?.enabled).toBe(true);
    expect(
      Object.entries(Vmray.actions)
        .filter(([, action]) => !action.isTool)
        .map(([name]) => name)
    ).toEqual(['submitSample', 'addTag', 'removeTag']);
  });

  it('accepts only an https instance URL', () => {
    const schema = Vmray.schema;
    expect(schema?.safeParse({ url: 'https://cloud.vmray.com' })?.success).toBe(true);
    expect(schema?.safeParse({ url: 'http://cloud.vmray.com' })?.success).toBe(false);
    expect(schema?.safeParse({ url: 'cloud.vmray.com' })?.success).toBe(false);
    const url = (length: number) => `https://${'a'.repeat(length - 8)}`;
    expect(schema?.safeParse({ url: url(2048) })?.success).toBe(true);
    expect(schema?.safeParse({ url: url(2049) })?.success).toBe(false);
  });

  it.each(['https://cloud.vmray.com/', 'https://vmray.example.com:8443'])(
    'accepts the instance URL %s',
    (url) => {
      expect(Vmray.schema?.safeParse({ url })?.success).toBe(true);
    }
  );

  it.each([
    'https://user:pass@cloud.vmray.com',
    'https://user@cloud.vmray.com',
    'https://cloud.vmray.com/ui',
    'https://cloud.vmray.com?key=1',
    'https://cloud.vmray.com/?',
    'https://cloud.vmray.com/#top',
  ])('refuses the instance URL %s', (url) => {
    const parsed = Vmray.schema?.safeParse({ url });
    expect(parsed?.success).toBe(false);
    expect(parsed?.error?.issues[0].message).toContain('Enter only the address');
  });

  describe('test', () => {
    it('reads one analysis', async () => {
      mockClient.get.mockResolvedValue({ data: { result: 'ok', data: [] } });
      await expect(Vmray.test?.handler(ctx)).resolves.toEqual({});
      expect(mockClient.get).toHaveBeenCalledWith(`${REST}/analysis`, {
        ...ACCEPT,
        params: { _limit: 1 },
      });
    });

    it('keeps the status and adds the VMRay text on a refused key', async () => {
      const error = vendorError(401, 'Authentication required');
      mockClient.get.mockRejectedValue(error);
      await expect(Vmray.test?.handler(ctx)).rejects.toBe(error);
      expect(error.message).toBe(
        'connection test: Request failed with status code 401: Authentication required'
      );
      expect(error.response?.status).toBe(401);
    });
  });

  describe('submitSample', () => {
    const body = { result: 'ok', data: { submissions: [{ submission_id: 7 }], errors: [] } };

    it('uploads a file as multipart with the optional fields', async () => {
      mockClient.post.mockResolvedValue({ data: body });
      const result = await run('submitSample', {
        fileContent: Buffer.from('MZ payload').toString('base64'),
        fileName: 'invoice.docm',
        comment: 'from case 1234',
        tags: 'phishing,case-1234',
        archivePassword: 'infected',
      });
      expect(result).toEqual(body);
      const [url, form, config] = mockClient.post.mock.calls[0];
      expect(url).toBe(`${REST}/sample/submit`);
      expect(config).toEqual(ACCEPT);
      expect(form).toBeInstanceOf(FormData);
      const file = (form as FormData).get('sample_file') as File;
      expect(file.name).toBe('invoice.docm');
      expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('MZ payload');
      expect((form as FormData).get('comment')).toBe('from case 1234');
      expect((form as FormData).get('tags')).toBe('phishing,case-1234');
      expect((form as FormData).get('archive_password')).toBe('infected');
      expect((form as FormData).has('sample_filename_b64enc')).toBe(false);
    });

    it('sends a non-ASCII file name through the base64 name field', async () => {
      mockClient.post.mockResolvedValue({ data: body });
      await run('submitSample', { fileContent: 'QUJD', fileName: 'rechnung-ä.pdf' });
      const form = mockClient.post.mock.calls[0][1] as FormData;
      expect(form.get('sample_filename_b64enc')).toBe('cmVjaG51bmctw6QucGRm');
      expect((form.get('sample_file') as File).name).toBe('@param=sample_filename_b64enc');
    });

    it('submits a URL as form fields', async () => {
      mockClient.post.mockResolvedValue({ data: body });
      await run('submitSample', { url: 'https://example.com/login', tags: 'phishing' });
      const form = mockClient.post.mock.calls[0][1];
      expect(form).toBeInstanceOf(URLSearchParams);
      expect(form.toString()).toBe('sample_url=https%3A%2F%2Fexample.com%2Flogin&tags=phishing');
    });

    it('throws the VMRay errors when nothing was submitted', async () => {
      mockClient.post.mockResolvedValue({
        data: {
          result: 'ok',
          data: {
            submissions: [],
            errors: [{ error_msg: 'File type not supported' }, { code: 5 }],
          },
        },
      });
      await expect(run('submitSample', { url: 'https://example.com' })).rejects.toThrow(
        'submitSample: File type not supported; {"code":5}'
      );
    });

    it('returns per-item errors next to a submission', async () => {
      const partial = {
        result: 'ok',
        data: { submissions: [{ submission_id: 7 }], errors: [{ error_msg: 'one file skipped' }] },
      };
      mockClient.post.mockResolvedValue({ data: partial });
      await expect(run('submitSample', { url: 'https://example.com' })).resolves.toEqual(partial);
    });

    it('keeps the axios error on a refused request', async () => {
      const error = vendorError(400, 'Invalid sample');
      mockClient.post.mockRejectedValue(error);
      await expect(run('submitSample', { url: 'https://example.com' })).rejects.toThrow(
        'submitSample: Request failed with status code 400: Invalid sample'
      );
      expect(mockClient.post).toHaveBeenCalledTimes(1);
    });

    it.each([
      [{}, 'Give exactly one of fileContent or url.'],
      [
        { url: 'https://example.com', fileContent: 'QUJD', fileName: 'a.exe' },
        'Give exactly one of fileContent or url.',
      ],
      [{ fileContent: 'QUJD' }, 'fileName is required with fileContent'],
      [{ url: 'https://example.com', fileName: 'a.exe' }, 'fileName is required with fileContent'],
    ])('refuses %j', (input, message) => {
      const parsed = SubmitSampleInputSchema.safeParse(input);
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map((i) => i.message).join(' ')).toContain(message);
    });

    it.each(['QUJ', 'QU JD', 'QUJD-_8=', 'not base64!'])(
      'refuses fileContent %j that is not padded standard base64',
      (fileContent) => {
        expect(SubmitSampleInputSchema.safeParse({ fileContent, fileName: 'a.exe' }).success).toBe(
          false
        );
      }
    );

    it('takes a file of 32 MiB and refuses one byte more', () => {
      const atLimit = Buffer.alloc(32 * 1024 * 1024).toString('base64');
      const overLimit = Buffer.alloc(32 * 1024 * 1024 + 1).toString('base64');
      expect(atLimit).toHaveLength(44_739_244);
      expect(
        SubmitSampleInputSchema.safeParse({ fileContent: atLimit, fileName: 'a.exe' }).success
      ).toBe(true);
      expect(
        SubmitSampleInputSchema.safeParse({ fileContent: overLimit, fileName: 'a.exe' }).success
      ).toBe(false);
    });

    it.each([
      ['url', 2048, (n: number) => `https://example.com/${'a'.repeat(n - 20)}`],
      ['comment', 1000, (n: number) => 'c'.repeat(n)],
      ['tags', 500, (n: number) => 't'.repeat(n)],
    ])('takes %s up to %d characters', (field, max, value) => {
      const input = (n: number) => ({ url: 'https://example.com', [field]: value(n) });
      expect(SubmitSampleInputSchema.safeParse(input(max)).success).toBe(true);
      expect(SubmitSampleInputSchema.safeParse(input(max + 1)).success).toBe(false);
    });

    it('refuses empty fileContent', () => {
      expect(
        SubmitSampleInputSchema.safeParse({ fileContent: '', fileName: 'a.exe' }).success
      ).toBe(false);
    });

    it('refuses unknown fields', () => {
      expect(
        SubmitSampleInputSchema.safeParse({ url: 'https://example.com', reanalyze: true }).success
      ).toBe(false);
    });
  });

  it('getSubmission reads the submission', async () => {
    const body = { result: 'ok', data: { submission_id: 7, submission_finished: false } };
    mockClient.get.mockResolvedValue({ data: body });
    await expect(run('getSubmission', { submissionId: 7 })).resolves.toEqual(body);
    expect(mockClient.get).toHaveBeenCalledWith(`${REST}/submission/7`, ACCEPT);
  });

  it('getSubmission names the action, the status and the VMRay text', async () => {
    mockClient.get.mockRejectedValue(vendorError(404, 'No such submission'));
    await expect(run('getSubmission', { submissionId: 9 })).rejects.toThrow(
      'getSubmission: Request failed with status code 404: No such submission'
    );
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });

  it('getSampleIOCs reads all IOCs or one verdict', async () => {
    mockClient.get.mockResolvedValue({ data: { result: 'ok', data: { iocs: {} } } });
    await run('getSampleIOCs', { sampleId: 3 });
    await run('getSampleIOCs', { sampleId: 3, verdict: 'malicious' });
    expect(mockClient.get.mock.calls.map((c) => c[0])).toEqual([
      `${REST}/sample/3/iocs`,
      `${REST}/sample/3/iocs/verdict/malicious`,
    ]);
  });

  it.each([
    ['d41d8cd98f00b204e9800998ecf8427e', 'md5'],
    ['DA39A3EE5E6B4B0D3255BFEF95601890AFD80709', 'sha1'],
    ['e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'sha256'],
  ])('getSampleByHash routes %s to %s', async (hash, type) => {
    mockClient.get.mockResolvedValue({ data: { result: 'ok', data: [] } });
    await expect(run('getSampleByHash', { hash })).resolves.toEqual({ result: 'ok', data: [] });
    expect(mockClient.get).toHaveBeenCalledWith(
      `${REST}/sample/${type}/${hash.toLowerCase()}`,
      ACCEPT
    );
  });

  it('getSampleByHash refuses a value that is not an MD5, SHA1 or SHA256 hash', () => {
    expect(GetSampleByHashInputSchema.safeParse({ hash: 'abc' }).success).toBe(false);
    expect(GetSampleByHashInputSchema.safeParse({ hash: 'g'.repeat(32) }).success).toBe(false);
  });

  it('getSampleMitreAttack reads the techniques', async () => {
    mockClient.get.mockResolvedValue({ data: { result: 'ok', data: {} } });
    await run('getSampleMitreAttack', { sampleId: 3 });
    expect(mockClient.get).toHaveBeenCalledWith(`${REST}/sample/3/mitre_attack`, ACCEPT);
  });

  it('addTag sends the encoded tag in the path with no body', async () => {
    mockClient.post.mockResolvedValue({ data: { result: 'ok', data: {} } });
    await run('addTag', { submissionId: 7, tag: ' triaged by/soc ' });
    expect(mockClient.post).toHaveBeenCalledWith(
      `${REST}/submission/7/tag/triaged%20by%2Fsoc`,
      undefined,
      ACCEPT
    );
  });

  it('removeTag deletes the encoded tag', async () => {
    const body = { result: 'ok', data: {} };
    mockClient.delete.mockResolvedValue({ data: body });
    await expect(run('removeTag', { submissionId: 7, tag: ' triaged by/soc ' })).resolves.toEqual(
      body
    );
    expect(mockClient.delete).toHaveBeenCalledWith(
      `${REST}/submission/7/tag/triaged%20by%2Fsoc`,
      ACCEPT
    );
  });

  it('removeTag names the action, the status and the VMRay text', async () => {
    mockClient.delete.mockRejectedValue(vendorError(404, 'No such submission'));
    await expect(run('removeTag', { submissionId: 9, tag: 'triaged' })).rejects.toThrow(
      'removeTag: Request failed with status code 404: No such submission'
    );
    expect(mockClient.delete).toHaveBeenCalledTimes(1);
  });

  it.each(['', '   ', '.', '..', 'a'.repeat(101)])('addTag and removeTag refuse tag %j', (tag) => {
    expect(AddTagInputSchema.safeParse({ submissionId: 7, tag }).success).toBe(false);
    expect(RemoveTagInputSchema.safeParse({ submissionId: 7, tag }).success).toBe(false);
  });

  it('listAnalyses sends _limit only when given', async () => {
    mockClient.get.mockResolvedValue({ data: { result: 'ok', data: [] } });
    await run('listAnalyses', { sampleId: 3 });
    await run('listAnalyses', { sampleId: 3, limit: 100 });
    expect(mockClient.get.mock.calls).toEqual([
      [`${REST}/analysis/sample/3`, ACCEPT],
      [`${REST}/analysis/sample/3`, { ...ACCEPT, params: { _limit: 100 } }],
    ]);
  });

  it('listAnalyses refuses a limit over 100 and ids below 1', () => {
    expect(ListAnalysesInputSchema.safeParse({ sampleId: 3, limit: 101 }).success).toBe(false);
    expect(ListAnalysesInputSchema.safeParse({ sampleId: 0 }).success).toBe(false);
  });
});
