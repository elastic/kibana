/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API_URL, inputError, mockCtx, runAction, sentRequest } from './test_helpers';

const SUBMITTED = {
  success: true,
  reports: {
    WINDOWS11X64: { status: '/api/v1/submit/188/', detail: '/api/v1/submit/188/report/' },
    OTHER: { status: '/api/v1/submit/', detail: '/api/v1/submit/report/' },
  },
};

describe('detonateFile', () => {
  it('uploads the decoded file with the sandbox flag and returns the submission ids', async () => {
    const ctx = mockCtx(SUBMITTED);
    await expect(
      runAction('detonateFile', ctx, {
        fileName: 'invoice.docm',
        fileContent: Buffer.from('MZ payload').toString('base64'),
        platform: 'WINDOWS11X64',
        sandbox: 'joe',
        importIndicators: false,
        notes: 'case-1234',
        filePassword: 'infected',
      })
    ).resolves.toEqual({ ...SUBMITTED, submissionIds: [188] });
    const request = sentRequest(ctx);
    expect(request).toMatchObject({ method: 'POST', url: `${API_URL}/api/v1/submit/new/` });
    const form = request.data as FormData;
    const file = form.get('file') as File;
    expect(file.name).toBe('invoice.docm');
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('MZ payload');
    expect(Object.fromEntries([...form.entries()].filter(([key]) => key !== 'file'))).toEqual({
      classification: 'private',
      platform: 'WINDOWS11X64',
      use_premium_sandbox: 'true',
      notes: 'case-1234',
      import_indicators: 'false',
      file_has_password: 'true',
      file_password: 'infected',
    });
  });

  it('accepts padded standard base64 only', () => {
    const base = { fileName: 'a.exe' };
    expect(inputError('detonateFile', { ...base, fileContent: 'QUJD' })).toBeUndefined();
    expect(inputError('detonateFile', { ...base, fileContent: 'QUI' })).toBeDefined();
    expect(inputError('detonateFile', { ...base, fileContent: 'QU-_' })).toBeDefined();
  });

  it('accepts a file name of 255 characters and refuses 256', () => {
    const input = (fileName: string) => ({ fileName, fileContent: 'QUJD' });
    expect(inputError('detonateFile', input('a'.repeat(255)))).toBeUndefined();
    expect(inputError('detonateFile', input('a'.repeat(256)))).toBeDefined();
  });
});

describe('detonateUrl', () => {
  it('submits the URL and sends no sandbox flag when none is chosen', async () => {
    const ctx = mockCtx(SUBMITTED);
    await expect(
      runAction('detonateUrl', ctx, { url: 'https://example.com/login' })
    ).resolves.toEqual({ ...SUBMITTED, submissionIds: [188] });
    const form = sentRequest(ctx).data as FormData;
    expect(Object.fromEntries(form.entries())).toEqual({
      url: 'https://example.com/login',
      classification: 'private',
    });
  });

  it('refuses a URL over 2,000 characters', () => {
    expect(inputError('detonateUrl', { url: `https://e.com/${'a'.repeat(1986)}` })).toBeUndefined();
    expect(inputError('detonateUrl', { url: `https://e.com/${'a'.repeat(1987)}` })).toBeDefined();
  });
});

describe('getDetonationReport', () => {
  it('reads the report by default and the status on request', async () => {
    const report = mockCtx({ id: 188 });
    await expect(
      runAction('getDetonationReport', report, { submissionId: '188' })
    ).resolves.toEqual({
      id: 188,
    });
    expect(sentRequest(report).url).toBe(`${API_URL}/api/v1/submit/188/report/`);
    const status = mockCtx({ status: 'done' });
    await runAction('getDetonationReport', status, { submissionId: 188, view: 'status' });
    expect(sentRequest(status).url).toBe(`${API_URL}/api/v1/submit/188/`);
  });
});
