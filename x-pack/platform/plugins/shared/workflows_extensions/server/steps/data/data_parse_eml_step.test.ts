/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dataParseEmlStepDefinition } from './data_parse_eml_step';
import { MAX_EML_DEPTH, MAX_EML_PARTS } from './eml_utils';
import { OutputSchema } from '../../../common/steps/data/data_parse_eml_step';
import type { StepHandlerContext } from '../../step_registry/types';

describe('dataParseEmlStepDefinition', () => {
  const createMockContext = (
    config: { source: unknown },
    input: Record<string, unknown> = {}
  ): StepHandlerContext<any, any> => ({
    config,
    input,
    rawInput: input as any,
    contextManager: {
      getContext: jest.fn(),
      getFakeRequest: jest.fn(),
      getScopedEsClient: jest.fn(),
      renderInputTemplate: jest.fn((val) => val),
      callKibanaApi: jest.fn(),
    },
    logger: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    },
    abortSignal: new AbortController().signal,
    stepId: 'test-parse-eml-step',
    stepType: 'data.parseEml',
  });

  const parse = (source: unknown, encoding?: string) =>
    dataParseEmlStepDefinition.handler(createMockContext({ source }, encoding ? { encoding } : {}));

  const lines = (...values: string[]) => values.join('\r\n');

  const phish = lines(
    'Received: from mx.corp.example by inbox.corp.example; Tue, 20 Jan 2026 08:00:05 +0000',
    'Received: from mail.bad.example by mx.corp.example; Tue, 20 Jan 2026 08:00:01 +0000',
    'Authentication-Results: mx.corp.example; spf=fail smtp.mailfrom=bad.example;',
    ' dmarc=fail header.from=bad.example',
    'From: "Payroll" <payroll@bad.example>',
    'Reply-To: collect@worse.example',
    'To: "Doe, Jane" <jane@corp.example>, finance@corp.example',
    'Cc: Leads: lead1@corp.example, lead2@corp.example;',
    'Subject: =?UTF-8?B?UGF5cm9sbCB1cGRhdGUg4oKs?=',
    'Date: Tue, 20 Jan 2026 09:00:00 +0100',
    'Message-ID: <1234@bad.example>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="outer"',
    '',
    '--outer',
    'Content-Type: multipart/alternative; boundary="inner"',
    '',
    '--inner',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Caf=C3=A9 bonus: http://bad.example/login',
    '--inner',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<a href="http://bad.example/login">Claim</a>',
    '--inner--',
    '--outer',
    'Content-Type: application/pdf; name="bonus.pdf"',
    'Content-Disposition: attachment; filename="bonus.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    'JVBERi0xLjQ=',
    '--outer--',
    ''
  );

  const report = lines(
    'From: jane@corp.example',
    'To: abuse@corp.example',
    'Subject: Suspicious email',
    'Content-Type: multipart/mixed; boundary="report"',
    '',
    '--report',
    'Content-Type: text/plain',
    '',
    'Please check',
    '--report',
    'Content-Type: message/rfc822',
    '',
    phish,
    '--report--',
    ''
  );

  it('parses addresses, headers, bodies and attachments', async () => {
    const { output, error } = await parse(phish);

    expect(error).toBeUndefined();
    expect(output).toEqual({
      from: { name: 'Payroll', address: 'payroll@bad.example' },
      reply_to: [{ name: '', address: 'collect@worse.example' }],
      to: [
        { name: 'Doe, Jane', address: 'jane@corp.example' },
        { name: '', address: 'finance@corp.example' },
      ],
      cc: [
        { name: '', address: 'lead1@corp.example' },
        { name: '', address: 'lead2@corp.example' },
      ],
      bcc: [],
      subject: 'Payroll update €',
      date: '2026-01-20T08:00:00.000Z',
      message_id: '<1234@bad.example>',
      headers: expect.objectContaining({
        received: [
          'from mx.corp.example by inbox.corp.example; Tue, 20 Jan 2026 08:00:05 +0000',
          'from mail.bad.example by mx.corp.example; Tue, 20 Jan 2026 08:00:01 +0000',
        ],
        'authentication-results': [
          'mx.corp.example; spf=fail smtp.mailfrom=bad.example; dmarc=fail header.from=bad.example',
        ],
        subject: ['=?UTF-8?B?UGF5cm9sbCB1cGRhdGUg4oKs?='],
      }),
      text: expect.stringContaining('Café bonus: http://bad.example/login'),
      html: expect.stringContaining('<a href="http://bad.example/login">Claim</a>'),
      attachments: [
        {
          filename: 'bonus.pdf',
          content_type: 'application/pdf',
          size: 8,
          content: 'JVBERi0xLjQ=',
        },
      ],
    });
    expect(OutputSchema.parse(output)).toEqual(output);
  });

  it('returns an attached email as an attachment that a second step can parse', async () => {
    const outer = await parse(report);

    expect(outer.output?.text?.trim()).toBe('Please check');
    expect(outer.output?.html).toBeNull();
    expect(outer.output?.attachments).toEqual([
      expect.objectContaining({ filename: null, content_type: 'message/rfc822' }),
    ]);

    const original = await parse(outer.output?.attachments[0].content, 'base64');
    expect(original.output).toEqual((await parse(phish)).output);
  });

  it('keeps the original bytes of a base64 source', async () => {
    const latin1 = lines(
      'From: a@b.example',
      'Content-Type: text/plain; charset=iso-8859-1',
      '',
      'é'
    );
    const { output } = await parse(Buffer.from(latin1, 'latin1').toString('base64'), 'base64');

    expect(output?.text?.trim()).toBe('é');
  });

  it.each([
    ['a byte order mark', '\uFEFF'],
    ['blank lines', '\r\n\n  '],
  ])('ignores %s before the headers', async (_name, prefix) => {
    const { output } = await parse(`${prefix}From: a@b.example\n\nbody`);

    expect(output?.from).toEqual({ name: '', address: 'a@b.example' });
  });

  it('uses null and empty lists for missing fields', async () => {
    const { output } = await parse('X-Test: 1\n\n');

    expect(output).toEqual({
      from: null,
      reply_to: [],
      to: [],
      cc: [],
      bcc: [],
      subject: null,
      date: null,
      message_id: null,
      headers: { 'x-test': ['1'] },
      text: null,
      html: null,
      attachments: [],
    });
  });

  it('keeps header names that match object prototype members', async () => {
    const { output } = await parse('constructor: a\n__proto__: b\nconstructor: c\n\nbody');

    expect(Object.entries(output?.headers ?? {})).toEqual([
      ['constructor', ['a', 'c']],
      ['__proto__', ['b']],
    ]);
  });

  it('keeps every From header and returns the first as the sender', async () => {
    const { output } = await parse('From: a@corp.example\nFrom: b@bad.example\n\nbody');

    expect(output?.from?.address).toBe('a@corp.example');
    expect(output?.headers.from).toEqual(['a@corp.example', 'b@bad.example']);
  });

  it('keeps a date that cannot be parsed', async () => {
    const { output } = await parse('Date: yesterday\n\nbody');

    expect(output?.date).toBe('yesterday');
  });

  it.each([
    ['plain text', 'hello there'],
    ['an empty string', ''],
    ['a base64 source without the encoding', Buffer.from(phish).toString('base64')],
  ])('rejects %s', async (_name, source) => {
    const { output, error } = await parse(source);

    expect(output).toBeUndefined();
    expect(error?.message).toContain('Source is not an email');
  });

  it('rejects a binary file', async () => {
    const { error } = await parse('0M8R4KGxGuEAAAAAAAAAAA==', 'base64');

    expect(error?.message).toContain('Source is not an email');
  });

  it.each([undefined, null, 42, { eml: 'From: a@b.example' }])(
    'rejects a non-string source: %p',
    async (source) => {
      const { error } = await parse(source);

      expect(error?.message).toBe('Source must be a string');
    }
  );

  it('applies the size limit to the decoded bytes of a base64 source', async () => {
    const body = 'a'.repeat(9 * 1024 * 1024);
    const { output, error } = await parse(
      Buffer.from(`Subject: Large\n\n${body}`).toString('base64'),
      'base64'
    );

    expect(error).toBeUndefined();
    expect(output?.text?.trim().length).toBe(body.length);
  });

  it.each([
    ['ASCII', 'a'.repeat(10 * 1024 * 1024 + 1), 'text'],
    ['multibyte', '€'.repeat(4 * 1024 * 1024), 'text'],
    ['base64', Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64'), 'base64'],
  ] as const)('rejects a %s source over the size limit', async (_name, source, encoding) => {
    const { error } = await parse(source, encoding);

    expect(error?.message).toBe('Source exceeds maximum allowed size of 10 MB');
  });

  it('rejects an email nested too deeply', async () => {
    const nested = Array.from(
      { length: MAX_EML_DEPTH + 1 },
      (_value, depth) => `Content-Type: multipart/mixed; boundary=b${depth}\n\n--b${depth}\n`
    ).join('');
    const { error } = await parse(nested);

    expect(error?.message).toContain(`${MAX_EML_DEPTH}`);
  });

  it('rejects an email with too many parts', async () => {
    const { error } = await parse(
      `Content-Type: multipart/mixed; boundary=b\n\n${'--b\n\n'.repeat(MAX_EML_PARTS)}`
    );

    expect(error?.message).toContain(`${MAX_EML_PARTS}`);
  });
});
