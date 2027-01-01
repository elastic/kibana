/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { JoeSandbox } from './joe_sandbox';

const CLOUD = 'https://jbxcloud.joesecurity.org/api';
const post = jest.fn();
const ctx = {
  client: { post },
  log: {},
  config: { apiUrl: CLOUD },
  secrets: { authType: 'api_key_header', apikey: 'test-api-key' },
} as unknown as ActionContext;

const run = (action: string, input: unknown) => JoeSandbox.actions[action].handler(ctx, input);
const schemaOf = (action: string) => JoeSandbox.actions[action].input;

describe('JoeSandbox submissions', () => {
  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: { data: { submission_id: '2001' } } });
  });

  describe('submitSample', () => {
    it('uploads the decoded file as the sample part with only the fixed fields', async () => {
      await expect(run('submitSample', { file: 'JVBERi0=' })).resolves.toEqual({
        submission_id: '2001',
      });
      expect(post).toHaveBeenCalledTimes(1);
      const [url, form, options] = post.mock.calls[0];
      expect(url).toBe(`${CLOUD}/v2/submission/new`);
      expect(options).toBeUndefined();
      expect(form).toBeInstanceOf(FormData);
      expect([...(form as FormData).keys()]).toEqual(['apikey', 'accept-tac', 'sample']);
      expect((form as FormData).get('accept-tac')).toBe('1');
      const sample = (form as FormData).get('sample') as File;
      expect(sample.name).toBe('sample');
      expect(Buffer.from(await sample.arrayBuffer()).toString()).toBe('%PDF-');
    });

    it('sends every option under its wire name, booleans as 1 or 0 and arrays as repeated parts', async () => {
      await run('submitSample', {
        file: 'QUJD',
        filename: 'invoice.pdf',
        systems: ['w10x64', 'w11x64'],
        tags: ['case-1', 'phishing'],
        internetAccess: true,
        internetSimulation: false,
        analysisTime: 120,
        documentPassword: 'docpw',
        archivePassword: 'infected',
        deleteAfterDays: 30,
        comments: 'from alert 42',
        reportCache: false,
        fastMode: true,
        secondaryResults: true,
        localizedInternetCountry: 'Germany',
        languageAndLocale: 'German - Germany',
        commandLineArgument: '/silent',
        encryptWithPassword: 'resultpw',
        priority: 5,
        otherParams: {
          'ssl-inspection': true,
          'url-reputation': false,
          'system-date': '2026-01-01',
        },
      });
      const form = post.mock.calls[0][1] as FormData;
      expect(Object.fromEntries([...form.entries()].filter(([key]) => key !== 'sample'))).toEqual({
        apikey: 'test-api-key',
        'accept-tac': '1',
        'internet-access': '1',
        'internet-simulation': '0',
        'analysis-time': '120',
        'office-files-password': 'docpw',
        'archive-password': 'infected',
        'delete-after-days': '30',
        comments: 'from alert 42',
        'report-cache': '0',
        'fast-mode': '1',
        'secondary-results': '1',
        'localized-internet-country': 'Germany',
        'language-and-locale': 'German - Germany',
        'command-line-argument': '/silent',
        'encrypt-with-password': 'resultpw',
        priority: '5',
        'ssl-inspection': '1',
        'url-reputation': '0',
        'system-date': '2026-01-01',
        'systems[]': 'w11x64',
        'tags[]': 'phishing',
      });
      expect(form.getAll('systems[]')).toEqual(['w10x64', 'w11x64']);
      expect(form.getAll('tags[]')).toEqual(['case-1', 'phishing']);
      expect((form.get('sample') as File).name).toBe('invoice.pdf');
    });

    it('accepts canonical padded base64 up to 10 MiB decoded and refuses anything else', () => {
      const schema = schemaOf('submitSample');
      const atLimit = 'A'.repeat(13981012) + 'AA==';
      expect(Buffer.from(atLimit, 'base64').byteLength).toBe(10485760);
      expect(schema.safeParse({ file: atLimit }).success).toBe(true);
      expect(schema.safeParse({ file: 'A'.repeat(13981012) + 'AAA=' }).success).toBe(false);
      for (const file of ['', 'QUJ', 'QUI', 'Pz8_', ' QUJD', 'QU JD', 'QUJD\n']) {
        expect(schema.safeParse({ file }).success).toBe(false);
      }
    });

    it('rejects an otherParams key outside the allowlist or a key that duplicates a named input', () => {
      const schema = schemaOf('submitSample');
      expect(
        schema.safeParse({ file: 'QUJD', otherParams: { 'ssl-inspection': true } }).success
      ).toBe(true);
      for (const key of [
        'apikey',
        'accept-tac',
        'sample',
        'url',
        'systems',
        'tags',
        'comments',
        'x',
      ]) {
        expect(schema.safeParse({ file: 'QUJD', otherParams: { [key]: '1' } }).success).toBe(false);
      }
      expect(schema.safeParse({ file: 'QUJD', unknownField: 1 }).success).toBe(false);
    });

    it('bounds the text and number options at their limits and refuses an empty text', () => {
      const schema = schemaOf('submitSample');
      const ok = (input: object) => schema.safeParse({ file: 'QUJD', ...input }).success;
      expect(ok({ documentPassword: 'p'.repeat(256) })).toBe(true);
      expect(ok({ documentPassword: 'p'.repeat(257) })).toBe(false);
      expect(ok({ priority: 10 })).toBe(true);
      expect(ok({ priority: 11 })).toBe(false);
      for (const comments of ['', '   ']) {
        expect(ok({ comments })).toBe(false);
      }
    });

    it('sends the passwords as typed, with leading and trailing spaces', async () => {
      const input = schemaOf('submitSample').parse({
        file: 'QUJD',
        documentPassword: '  doc pw ',
        archivePassword: ' infected',
        encryptWithPassword: 'result pw  ',
      });
      await run('submitSample', input);
      const form = post.mock.calls[0][1] as FormData;
      expect(form.get('office-files-password')).toBe('  doc pw ');
      expect(form.get('archive-password')).toBe(' infected');
      expect(form.get('encrypt-with-password')).toBe('result pw  ');
    });

    it('bounds the passwords at 256 characters with the spaces counted and refuses only whitespace', () => {
      const schema = schemaOf('submitSample');
      for (const field of ['documentPassword', 'archivePassword', 'encryptWithPassword']) {
        const parse = (value: string) => schema.safeParse({ file: 'QUJD', [field]: value });
        expect(parse(` ${'p'.repeat(254)} `).success).toBe(true);
        expect(parse(` ${'p'.repeat(255)} `).success).toBe(false);
        expect(parse('').success).toBe(false);
        for (const blank of ['   ', '\t \n']) {
          const result = parse(blank);
          expect(result.success).toBe(false);
          expect(result.error?.issues.map(({ message }) => message)).toEqual([
            'A password cannot be only whitespace',
          ]);
        }
      }
    });
  });

  describe('submitUrl', () => {
    it('posts the URL with the terms acceptance and the given options only', async () => {
      await expect(
        run('submitUrl', {
          url: 'https://example.com',
          browser: 'chrome',
          systems: ['w10x64'],
          internetAccess: false,
        })
      ).resolves.toEqual({ submission_id: '2001' });
      const [url, form, options] = post.mock.calls[0];
      expect(url).toBe(`${CLOUD}/v2/submission/new`);
      expect(options).toEqual({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      expect((form as URLSearchParams).toString()).toBe(
        'apikey=test-api-key&url=https%3A%2F%2Fexample.com&accept-tac=1&internet-access=0&browser=chrome&systems%5B%5D=w10x64'
      );
    });

    it('accepts http and https URLs up to 2048 characters only', () => {
      const schema = schemaOf('submitUrl');
      const longest = 'https://example.com/' + 'a'.repeat(2028);
      expect(schema.safeParse({ url: longest }).success).toBe(true);
      expect(schema.safeParse({ url: `${longest}a` }).success).toBe(false);
      expect(schema.safeParse({ url: 'http://example.com' }).success).toBe(true);
      for (const url of ['ftp://example.com', 'example.com', '']) {
        expect(schema.safeParse({ url }).success).toBe(false);
      }
      expect(schema.safeParse({ url: 'https://example.com', documentPassword: 'x' }).success).toBe(
        false
      );
    });

    it('sends the result password as typed in the urlencoded body', async () => {
      const input = schemaOf('submitUrl').parse({
        url: 'https://example.com',
        encryptWithPassword: ' result pw ',
      });
      await run('submitUrl', input);
      expect((post.mock.calls[0][1] as URLSearchParams).toString()).toBe(
        'apikey=test-api-key&url=https%3A%2F%2Fexample.com&accept-tac=1&encrypt-with-password=+result+pw+'
      );
    });
  });
});

describe('JoeSandbox repeat submissions', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it.each([
    ['submitSample', { file: 'QUJD' }],
    ['submitUrl', { url: 'https://example.com' }],
  ])(
    '%s sends a new submission on every call and returns each submission id',
    async (action, input) => {
      post
        .mockResolvedValueOnce({ data: { data: { submission_id: '2001' } } })
        .mockResolvedValueOnce({ data: { data: { submission_id: '2002' } } });
      await expect(run(action, input)).resolves.toEqual({ submission_id: '2001' });
      await expect(run(action, input)).resolves.toEqual({ submission_id: '2002' });
      expect(post).toHaveBeenCalledTimes(2);
    }
  );
});

describe('JoeSandbox downloadReport', () => {
  const answer = (body: string | Buffer, headers: Record<string, string>) => {
    const bytes = Buffer.from(body);
    post.mockResolvedValue({
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      headers,
    });
  };

  beforeEach(() => {
    post.mockReset();
  });

  it('returns a text report as utf-8 with the server file name', async () => {
    answer('{"analysis":{}}', {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="report-1001.json"',
    });
    await expect(
      run('downloadReport', { webid: '1001', type: 'jsonfixed', run: 0 })
    ).resolves.toEqual({
      filename: 'report-1001.json',
      contentType: 'application/json',
      sizeBytes: 15,
      encoding: 'utf-8',
      content: '{"analysis":{}}',
    });
    const [url, form, options] = post.mock.calls[0];
    expect(url).toBe(`${CLOUD}/v2/analysis/download`);
    expect((form as URLSearchParams).toString()).toBe(
      'apikey=test-api-key&webid=1001&type=jsonfixed&run=0'
    );
    expect(options).toEqual({
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      responseType: 'arraybuffer',
      maxContentLength: 5_000_000,
    });
  });

  it('returns a binary report as base64 and falls back to the type as file name', async () => {
    answer(Buffer.from([0x25, 0x50, 0x44, 0x46, 0xff]), { 'content-type': 'application/pdf' });
    await expect(run('downloadReport', { webid: '1001', type: 'pdf' })).resolves.toEqual({
      filename: 'pdf',
      contentType: 'application/pdf',
      sizeBytes: 5,
      encoding: 'base64',
      content: 'JVBERv8=',
    });
    expect((post.mock.calls[0][1] as URLSearchParams).has('run')).toBe(false);
  });

  it.each(['text/html', 'application/xml', 'application/ld+json', 'application/xhtml+xml'])(
    'treats %s as text',
    async (contentType) => {
      answer('<a/>', { 'content-type': contentType });
      const result = (await run('downloadReport', { webid: '1', type: 'html' })) as {
        encoding: string;
      };
      expect(result.encoding).toBe('utf-8');
    }
  );

  it('caps the response at 5,000,000 bytes and never above the Kibana response limit', async () => {
    const limitOf = async (kibanaLimit: number | undefined) => {
      post.mockClear();
      answer('x', { 'content-type': 'text/plain' });
      const client = { post, defaults: { maxContentLength: kibanaLimit } };
      await JoeSandbox.actions.downloadReport.handler(
        { ...ctx, client } as unknown as ActionContext,
        {
          webid: '1',
          type: 'bins',
        }
      );
      return post.mock.calls[0][2].maxContentLength;
    };
    expect(await limitOf(1_048_576)).toBe(1_048_576);
    expect(await limitOf(10_000_000)).toBe(5_000_000);
    expect(await limitOf(undefined)).toBe(5_000_000);
    expect(await limitOf(-1)).toBe(5_000_000);
  });

  it('keeps the HTTP client error that names the limit when a report is too large', async () => {
    post.mockRejectedValue(new Error('maxContentLength size of 5000000 exceeded'));
    await expect(run('downloadReport', { webid: '1', type: 'bins' })).rejects.toThrow(
      'maxContentLength size of 5000000 exceeded'
    );
  });

  it('refuses the sample type in any case and keeps the other inputs bounded', () => {
    const schema = schemaOf('downloadReport');
    for (const type of ['sample', 'SAMPLE', ' Sample ']) {
      expect(schema.safeParse({ webid: '1', type }).success).toBe(false);
    }
    expect(schema.safeParse({ webid: '1', type: 'samples' }).success).toBe(true);
    expect(schema.safeParse({ webid: '1', type: 'html', run: 100 }).success).toBe(true);
    expect(schema.safeParse({ webid: '1', type: 'html', run: 101 }).success).toBe(false);
    expect(schema.safeParse({ webid: '1', type: 'html', run: -1 }).success).toBe(false);
    expect(schema.safeParse({ webid: '1/../2', type: 'html' }).success).toBe(false);
  });
});

describe('JoeSandbox read inputs', () => {
  it('accepts MD5, SHA-1 and SHA-256 hex only', () => {
    const schema = schemaOf('searchByHash');
    for (const hash of ['d41d8cd98f00b204e9800998ecf8427e', 'a'.repeat(40), 'A'.repeat(64)]) {
      expect(schema.safeParse({ hash }).success).toBe(true);
    }
    for (const hash of ['', 'a'.repeat(31), 'a'.repeat(33), 'g'.repeat(32), 'a'.repeat(65)]) {
      expect(schema.safeParse({ hash }).success).toBe(false);
    }
  });

  it('accepts numeric submission ids and webids up to 64 digits, trimmed', () => {
    expect(schemaOf('getSubmissionInfo').safeParse({ submissionId: ' 2001 ' })).toMatchObject({
      success: true,
      data: { submissionId: '2001' },
    });
    expect(schemaOf('getAnalysisInfo').safeParse({ webid: '1'.repeat(64) }).success).toBe(true);
    for (const webid of ['', '   ', '1'.repeat(65), 'abc', '1.0', '..']) {
      expect(schemaOf('getAnalysisInfo').safeParse({ webid }).success).toBe(false);
    }
  });

  it('bounds the list token and the URL search', () => {
    expect(schemaOf('listAnalyses').safeParse({ paginationNext: 'x'.repeat(512) }).success).toBe(
      true
    );
    expect(schemaOf('listAnalyses').safeParse({ paginationNext: 'x'.repeat(513) }).success).toBe(
      false
    );
    expect(schemaOf('searchByUrl').safeParse({ url: 'x'.repeat(2048) }).success).toBe(true);
    expect(schemaOf('searchByUrl').safeParse({ url: 'x'.repeat(2049) }).success).toBe(false);
    expect(schemaOf('listAnalyses').safeParse({}).success).toBe(true);
    expect(schemaOf('isOnline').safeParse({ extra: 1 }).success).toBe(false);
  });
});

describe('JoeSandbox vendor errors', () => {
  const vendorError = (status: number, code: number, message: string) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
      response: { status, data: { errors: [{ code, message }] } },
    });

  beforeEach(() => {
    post.mockReset();
  });

  it('adds the Joe Sandbox error of a byte body to the error when the report is requested before the analysis finished', async () => {
    const bytes = Buffer.from(
      JSON.stringify({ errors: [{ code: 3, message: 'The analysis is not finished yet.' }] })
    );
    const error = Object.assign(new Error('Request failed with status code 400'), {
      response: {
        status: 400,
        data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      },
    });
    post.mockRejectedValue(error);
    await expect(run('downloadReport', { webid: '1002', type: 'html' })).rejects.toBe(error);
    expect(error.message).toBe(
      'Request failed with status code 400. Joe Sandbox downloadReport error code 3: The analysis is not finished yet.'
    );
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('redacts the API key and the submitted passwords from a Joe Sandbox error message', async () => {
    const error = vendorError(
      400,
      3,
      'Invalid parameter: key test-api-key, office pw doc-secret, archive arc-secret, encrypt enc-secret.'
    );
    post.mockRejectedValue(error);
    await expect(
      run('submitSample', {
        file: 'QUJD',
        documentPassword: 'doc-secret',
        archivePassword: 'arc-secret',
        encryptWithPassword: 'enc-secret',
      })
    ).rejects.toBe(error);
    expect(error.message).toBe(
      'Request failed with status code 400. Joe Sandbox submitSample error code 3: Invalid parameter: key [REDACTED], office pw [REDACTED], archive [REDACTED], encrypt [REDACTED].'
    );
  });

  it.each([
    [
      'submitUrl',
      { url: 'https://example.com', priority: 3 },
      vendorError(400, 3, 'Invalid parameter.'),
      'Request failed with status code 400. Joe Sandbox submitUrl error code 3: Invalid parameter.',
    ],
    [
      'submitSample',
      { file: 'QUJD', deleteAfterDays: 5 },
      vendorError(403, 7, 'Permission denied.'),
      'Request failed with status code 403. Joe Sandbox submitSample error code 7: Permission denied.',
    ],
  ])(
    '%s throws a Cloud-only or on-premises-only option refusal with its code and sends one request',
    async (action, input, error, message) => {
      post.mockRejectedValue(error);
      await expect(run(action, input)).rejects.toBe(error);
      expect(error.message).toBe(message);
      expect(post).toHaveBeenCalledTimes(1);
    }
  );
});
