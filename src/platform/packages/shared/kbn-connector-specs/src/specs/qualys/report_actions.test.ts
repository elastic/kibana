/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  answer,
  expectInputs,
  listOutput,
  mockCtx,
  runAction,
  sentRequests,
  simpleError,
  simpleReturn,
} from './test_helpers';

const reportList = (state?: string, format = 'CSV') =>
  listOutput(
    'REPORT_LIST_OUTPUT',
    state === undefined
      ? ''
      : `<REPORT_LIST><REPORT><ID>5001</ID><TITLE><![CDATA[Lab report]]></TITLE><TYPE>Scan</TYPE><USER_LOGIN>api_user</USER_LOGIN>
        <LAUNCH_DATETIME>2026-12-15T10:00:00Z</LAUNCH_DATETIME><OUTPUT_FORMAT>${format}</OUTPUT_FORMAT><SIZE>12 KB</SIZE>
        <STATUS><STATE>${state}</STATE><PERCENT>100</PERCENT></STATUS><EXPIRATION_DATETIME>2026-12-22T10:00:00Z</EXPIRATION_DATETIME></REPORT></REPORT_LIST>`
  );

describe('launchReport', () => {
  it('launches the template and returns the report ID', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleReturn('New report launched', { ID: '5001' }))
    );
    const result = await runAction('launchReport', ctx, {
      templateId: '14759486',
      outputFormat: 'csv',
      reportType: 'Scan',
      reportRefs: 'scan/1765790000.12345',
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      url: 'https://qualysapi.qualys.com/api/3.0/fo/report/',
      params: { action: 'launch' },
      data: 'template_id=14759486&output_format=csv&report_type=Scan&report_refs=scan%2F1765790000.12345',
    });
    expect(result).toEqual({ reportId: '5001', message: 'New report launched' });
  });

  it('fails with the Qualys code of an invalid template', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleError('1905', 'parameter template_id has invalid value'))
    );
    await expect(
      runAction('launchReport', ctx, { templateId: '1', outputFormat: 'pdf' })
    ).rejects.toThrow(
      'launchReport failed: Qualys error 1905: parameter template_id has invalid value'
    );
  });

  it('checks its inputs', () => {
    expectInputs('launchReport', [
      [{ templateId: '1', outputFormat: 'xml' }, true],
      [{ templateId: '1' }, false],
      [{ outputFormat: 'xml' }, false],
      [{ templateId: '1', outputFormat: 'xlsx' }, false],
      [{ templateId: '1', outputFormat: 'xml', reportTitle: 'x'.repeat(129) }, false],
      [{ templateId: '1', outputFormat: 'xml', reportRefs: 'report/1' }, false],
    ]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['the required inputs only', {}, ''],
    [
      'title, IPs, asset groups and scan references',
      { reportTitle: 'Lab', ips: '10.0.0.1', assetGroupIds: '11', reportRefs: 'scan/1.2' },
      '&report_title=Lab&ips=10.0.0.1&asset_group_ids=11&report_refs=scan%2F1.2',
    ],
    [
      'type, asset groups and scan references',
      { reportType: 'Scan', assetGroupIds: '11', reportRefs: 'scan/1.2' },
      '&report_type=Scan&asset_group_ids=11&report_refs=scan%2F1.2',
    ],
    [
      'type, title and IPs',
      { reportType: 'Map', reportTitle: 'Lab', ips: '10.0.0.1' },
      '&report_type=Map&report_title=Lab&ips=10.0.0.1',
    ],
    [
      'IPs and scan references',
      { ips: '10.0.0.1', reportRefs: 'scan/1.2' },
      '&ips=10.0.0.1&report_refs=scan%2F1.2',
    ],
    [
      'title and asset groups',
      { reportTitle: 'Lab', assetGroupIds: '11' },
      '&report_title=Lab&asset_group_ids=11',
    ],
  ])('sends exactly the inputs set: %s', async (_name, input, rest) => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(simpleReturn('ok', { ID: '5001' })));
    const result = await runAction('launchReport', ctx, {
      templateId: '14759486',
      outputFormat: 'csv',
      ...input,
    });
    expect(sentRequests(ctx)).toHaveLength(1);
    expect(sentRequests(ctx)[0].data).toBe(`template_id=14759486&output_format=csv${rest}`);
    expect(result).toEqual({ reportId: '5001', message: 'ok' });
  });
});

describe('listReports', () => {
  it('maps the reports and sends the filters', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(reportList('Finished')));
    const result = await runAction('listReports', ctx, {
      state: 'Finished',
      userLogin: 'api_user',
    });
    expect(sentRequests(ctx)[0].params).toEqual({
      action: 'list',
      state: 'Finished',
      user_login: 'api_user',
    });
    expect(result).toEqual({
      reports: [
        {
          id: '5001',
          title: 'Lab report',
          type: 'Scan',
          userLogin: 'api_user',
          launchDatetime: '2026-12-15T10:00:00Z',
          outputFormat: 'CSV',
          size: '12 KB',
          status: { state: 'Finished', message: undefined, percent: 100 },
          expirationDatetime: '2026-12-22T10:00:00Z',
        },
      ],
    });
  });
});

describe('fetchReport', () => {
  it('returns the text and file name with exactly one request', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(
      answer('"IP","QID"\n', {
        'content-type': 'text/csv;charset=UTF-8',
        'content-disposition': 'attachment; filename="Lab_report.csv"',
      })
    );
    const result = await runAction('fetchReport', ctx, { id: '5001' });
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
    expect(sentRequests(ctx)[0].params).toEqual({ action: 'fetch', id: '5001' });
    expect(result).toEqual({
      id: '5001',
      format: 'csv',
      content: '"IP","QID"\n',
      contentLength: 11,
      truncated: false,
      fileName: 'Lab_report.csv',
    });
  });

  it('leaves the Kibana response size limit as the operator set it', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(answer('a,b', { 'content-type': 'text/csv' }));
    await runAction('fetchReport', ctx, { id: '5001' });
    expect(sentRequests(ctx)[0]).not.toHaveProperty('maxContentLength');
  });

  it('keeps the axios size text and names the setting to raise when the report is above the response size limit', async () => {
    const ctx = mockCtx();
    const error = new Error('maxContentLength size of 1048576 exceeded');
    ctx.client.request.mockRejectedValue(error);
    await expect(runAction('fetchReport', ctx, { id: '5001' })).rejects.toBe(error);
    expect(error.message).toBe(
      'fetchReport failed: maxContentLength size of 1048576 exceeded. Raise xpack.actions.maxResponseContentLength (and max-step-size in a workflow), or narrow the request.'
    );
  });

  it('cuts the text at 50,000 characters by default', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(
      answer('x'.repeat(50_001), { 'content-type': 'text/xml' })
    );
    const result = await runAction('fetchReport', ctx, { id: '5001' });
    expect((result.content as string).length).toBe(50_000);
    expect(result).toMatchObject({ format: 'xml', contentLength: 50_001, truncated: true });
  });

  it('returns up to maxChars characters, at most 250,000', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(
      answer('x'.repeat(250_001), { 'content-type': 'text/xml' })
    );
    const result = await runAction('fetchReport', ctx, { id: '5001', maxChars: 250_000 });
    expect((result.content as string).length).toBe(250_000);
    expect(result).toMatchObject({ contentLength: 250_001, truncated: true });
    expectInputs('fetchReport', [
      [{ id: '5001', maxChars: 999 }, false],
      [{ id: '5001', maxChars: 1000 }, true],
      [{ id: '5001', maxChars: 250_001 }, false],
    ]);
  });

  it('fails with the Qualys code and text of a report that is not finished', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(
      answer(simpleError('7001', 'Report is not finished'), { 'content-type': 'text/xml' })
    );
    await expect(runAction('fetchReport', ctx, { id: '5001' })).rejects.toThrow(
      'fetchReport failed: Qualys error 7001: Report is not finished'
    );
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });

  it.each(['application/pdf', 'application/zip', 'application/octet-stream'])(
    'refuses a %s answer, naming the content type',
    async (contentType) => {
      const ctx = mockCtx();
      ctx.client.request.mockResolvedValue(answer('PK', { 'content-type': contentType }));
      await expect(runAction('fetchReport', ctx, { id: '5001' })).rejects.toThrow(
        `fetchReport cannot return report 5001: Qualys sent ${contentType}; launch the report as csv or xml.`
      );
    }
  );

  it('refuses a DOCX answer, although its content type names xml', async () => {
    const ctx = mockCtx();
    const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    ctx.client.request.mockResolvedValue(answer('PK', { 'content-type': docx }));
    await expect(runAction('fetchReport', ctx, { id: '5001' })).rejects.toThrow(
      `fetchReport cannot return report 5001: Qualys sent ${docx}; launch the report as csv or xml.`
    );
  });
});
