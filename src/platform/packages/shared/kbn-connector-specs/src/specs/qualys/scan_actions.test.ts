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
  httpError,
  listOutput,
  mockCtx,
  runAction,
  sentRequests,
  simpleError,
  simpleReturn,
} from './test_helpers';

const REF = 'scan/1765790000.12345';
const scanList = (state?: string) =>
  listOutput(
    'SCAN_LIST_OUTPUT',
    state === undefined
      ? ''
      : `<SCAN_LIST><SCAN><REF>${REF}</REF><TYPE>API</TYPE><TITLE><![CDATA[Lab scan]]></TITLE><USER_LOGIN>api_user</USER_LOGIN>
        <LAUNCH_DATETIME>2026-12-15T10:00:00Z</LAUNCH_DATETIME><DURATION>00:05:00</DURATION><PROCESSED>1</PROCESSED>
        <STATUS><STATE>${state}</STATE></STATUS><TARGET><![CDATA[10.50.0.1]]></TARGET></SCAN></SCAN_LIST>`
  );

describe('launchScan', () => {
  it('launches on 3.0 and returns the reference and ID', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleReturn('New vm scan launched', { ID: '991', REFERENCE: REF }))
    );
    const result = await runAction('launchScan', ctx, {
      scanTitle: 'Lab scan',
      ip: '10.50.0.1',
      optionTitle: 'Initial Options',
      scannerName: 'lab_scanner',
      priority: 0,
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      url: 'https://qualysapi.qualys.com/api/3.0/fo/scan/',
      params: { action: 'launch' },
      data: 'scan_title=Lab+scan&ip=10.50.0.1&option_title=Initial+Options&iscanner_name=lab_scanner&priority=0',
    });
    expect(result).toEqual({ scanReference: REF, scanId: '991', message: 'New vm scan launched' });
  });

  it('returns a null reference when Qualys sends none', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(simpleReturn('ok', {})));
    const result = await runAction('launchScan', ctx, { assetGroupIds: '11', optionId: '5' });
    expect(result.scanReference).toBeNull();
  });

  it('needs a target and exactly one option profile', () => {
    expectInputs('launchScan', [
      [{ ip: '10.0.0.1', optionId: '1' }, true],
      [{}, false],
      [{ optionId: '1' }, false],
      [{ ip: '10.0.0.1' }, false],
      [{ ip: '10.0.0.1', optionId: '1', optionTitle: 'x' }, false],
      [{ ip: '10.0.0.1', optionId: '1', priority: 10 }, false],
      [{ ip: '10.0.0.1', optionId: '1', scanTitle: 'x'.repeat(2001) }, false],
      [{ ip: '10.0.0.1', optionId: '1', extra: true }, false],
    ]);
  });

  it('refuses a blank scan title and accepts a one-character one', () => {
    expectInputs('launchScan', [
      [{ ip: '10.0.0.1', optionId: '1', scanTitle: '   ' }, false],
      [{ ip: '10.0.0.1', optionId: '1', scanTitle: 'x' }, true],
    ]);
  });

  // Optional inputs in pairwise combinations; a row without a target or option profile gets the
  // smallest valid one, so each row still shows that no input is dropped or leaks into another.
  it.each<[string, Record<string, unknown>, string]>([
    ['the required inputs only', { ip: '10.0.0.1', optionId: '5' }, 'ip=10.0.0.1&option_id=5'],
    [
      'title, option title, scanner and priority',
      {
        scanTitle: 'Weekly',
        assetGroupIds: '11',
        optionTitle: 'Initial Options',
        scannerName: 'lab_scanner',
        priority: 5,
      },
      'scan_title=Weekly&asset_group_ids=11&option_title=Initial+Options&iscanner_name=lab_scanner&priority=5',
    ],
    [
      'title, IPs, asset groups and option ID',
      { scanTitle: 'Weekly', ip: '10.0.0.1', assetGroupIds: '11', optionId: '5' },
      'scan_title=Weekly&ip=10.0.0.1&asset_group_ids=11&option_id=5',
    ],
    [
      'option ID and priority',
      { ip: '10.0.0.1', optionId: '5', priority: 9 },
      'ip=10.0.0.1&option_id=5&priority=9',
    ],
    [
      'asset groups and scanner',
      { assetGroupIds: '11', optionId: '5', scannerName: 'lab_scanner' },
      'asset_group_ids=11&option_id=5&iscanner_name=lab_scanner',
    ],
    [
      'IPs and option title',
      { ip: '10.0.0.1', optionTitle: 'Initial Options' },
      'ip=10.0.0.1&option_title=Initial+Options',
    ],
  ])('sends exactly the inputs set: %s', async (_name, input, data) => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleReturn('New vm scan launched', { ID: '991', REFERENCE: REF }))
    );
    const result = await runAction('launchScan', ctx, input);
    expect(sentRequests(ctx)).toHaveLength(1);
    expect(sentRequests(ctx)[0].data).toBe(data);
    expect(result).toEqual({ scanReference: REF, scanId: '991', message: 'New vm scan launched' });
  });

  it('refuses every input at once, because it names two option profiles', () => {
    expectInputs('launchScan', [
      [
        {
          ip: '10.0.0.1',
          assetGroupIds: '11',
          optionId: '5',
          optionTitle: 'Initial Options',
          scannerName: 'lab_scanner',
          priority: 5,
        },
        false,
      ],
    ]);
  });

  it.each([403, 409])('throws HTTP %i once as the platform error', async (status) => {
    const ctx = mockCtx();
    const error = httpError(status, 'denied');
    ctx.client.request.mockRejectedValueOnce(error);
    await expect(runAction('launchScan', ctx, { ip: '10.0.0.1', optionId: '5' })).rejects.toBe(
      error
    );
    expect(sentRequests(ctx)).toHaveLength(1);
  });

  it('fails with the Qualys code and text of a refused launch', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleError('1905', 'parameter option_id has invalid value'))
    );
    const error = (await runAction('launchScan', ctx, { ip: '10.0.0.1', optionId: '5' }).catch(
      (e: Error) => e
    )) as Error;
    expect(error.message).toBe(
      'launchScan failed: Qualys error 1905: parameter option_id has invalid value'
    );
    expect(error.message).not.toContain('test-password');
  });
});

describe('listScans', () => {
  it('always asks for the status and maps the scans', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(scanList('Running')));
    const result = await runAction('listScans', ctx, {
      state: ['Running', 'Queued'],
      launchedAfterDatetime: '2026-12-01',
      showLast: true,
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'GET',
      url: 'https://qualysapi.qualys.com/api/3.0/fo/scan/',
      params: {
        action: 'list',
        show_status: '1',
        state: 'Running,Queued',
        launched_after_datetime: '2026-12-01',
        show_last: '1',
      },
    });
    expect(result).toEqual({
      scans: [
        {
          ref: REF,
          title: 'Lab scan',
          type: 'API',
          userLogin: 'api_user',
          launchDatetime: '2026-12-15T10:00:00Z',
          duration: '00:05:00',
          processed: true,
          status: { state: 'Running', subState: undefined },
          target: '10.50.0.1',
        },
      ],
    });
  });

  it('looks past the last 30 days for a scanRef, unless launchedAfterDatetime is given', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(answer(scanList('Finished')));
    await runAction('listScans', ctx, { scanRef: REF });
    await runAction('listScans', ctx, { scanRef: REF, launchedAfterDatetime: '2026-12-01' });
    await runAction('listScans', ctx, {});
    const [byRef, byRefAndDate, unfiltered] = sentRequests(ctx).map(
      (r) => (r.params as Record<string, string>).launched_after_datetime
    );
    expect([byRef, byRefAndDate, unfiltered]).toEqual(['2000-01-01', '2026-12-01', undefined]);
  });

  it('accepts a date or a UTC date-time without fractions', () => {
    expectInputs('listScans', [
      [{ launchedAfterDatetime: '2026-12-01T10:00:00Z' }, true],
      [{ launchedAfterDatetime: '2026-12-01T10:00:00.123Z' }, false],
      [{ launchedAfterDatetime: '01/12/2026' }, false],
      [{ scanRef: 'scan/1' }, false],
      [{ state: ['Done'] }, false],
    ]);
  });
});

describe('getScanResults', () => {
  it('returns json rows, 100 by default, with truncated true when there are more', async () => {
    const ctx = mockCtx();
    const rows = Array.from({ length: 101 }, (_, i) => ({ ip: '10.50.0.1', qid: i }));
    ctx.client.request.mockResolvedValueOnce(answer(JSON.stringify(rows)));
    const result = await runAction('getScanResults', ctx, { scanRef: REF });
    expect(sentRequests(ctx)[0].params).toEqual({
      action: 'fetch',
      scan_ref: REF,
      mode: 'brief',
      output_format: 'json',
    });
    expect(result.totalRows).toBe(101);
    expect((result.results as unknown[]).length).toBe(100);
    expect(result.truncated).toBe(true);
  });

  it('returns up to maxRows rows, at most 1000', async () => {
    const ctx = mockCtx();
    const rows = Array.from({ length: 1001 }, (_, i) => ({ ip: '10.50.0.1', qid: i }));
    ctx.client.request.mockResolvedValueOnce(answer(JSON.stringify(rows)));
    const result = await runAction('getScanResults', ctx, { scanRef: REF, maxRows: 1000 });
    expect((result.results as unknown[]).length).toBe(1000);
    expect(result).toMatchObject({ totalRows: 1001, truncated: true });
    expectInputs('getScanResults', [
      [{ scanRef: REF, maxRows: 0 }, false],
      [{ scanRef: REF, maxRows: 1000 }, true],
      [{ scanRef: REF, maxRows: 1001 }, false],
      [{ scanRef: REF, maxChars: 999 }, false],
      [{ scanRef: REF, maxChars: 250_000 }, true],
      [{ scanRef: REF, maxChars: 250_001 }, false],
    ]);
  });

  it('cuts csv text at 50,000 characters by default and at maxChars when set', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(answer('x'.repeat(60_000)));
    const byDefault = await runAction('getScanResults', ctx, { scanRef: REF, outputFormat: 'csv' });
    expect((byDefault.content as string).length).toBe(50_000);
    expect(byDefault.truncated).toBe(true);
    const wide = await runAction('getScanResults', ctx, {
      scanRef: REF,
      outputFormat: 'csv',
      maxChars: 70_000,
    });
    expect((wide.content as string).length).toBe(60_000);
    expect(wide.truncated).toBe(false);
  });

  it('leaves the Kibana response size limit as the operator set it', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer('[]'));
    await runAction('getScanResults', ctx, { scanRef: REF, outputFormat: 'json_extended' });
    expect(sentRequests(ctx)[0]).not.toHaveProperty('maxContentLength');
  });

  it('keeps the axios size text and names the setting to raise when the results are above the response size limit', async () => {
    const ctx = mockCtx();
    const error = new Error('maxContentLength size of 1048576 exceeded');
    ctx.client.request.mockRejectedValueOnce(error);
    await expect(runAction('getScanResults', ctx, { scanRef: REF })).rejects.toBe(error);
    expect(error.message).toBe(
      'getScanResults failed: maxContentLength size of 1048576 exceeded. Raise xpack.actions.maxResponseContentLength (and max-step-size in a workflow), or narrow the request.'
    );
  });

  it('returns csv text whole when it is under the cap', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer('"IP","QID"\n"10.50.0.1","38170"\n'));
    const result = await runAction('getScanResults', ctx, { scanRef: REF, outputFormat: 'csv' });
    expect(result).toEqual({
      format: 'csv',
      content: '"IP","QID"\n"10.50.0.1","38170"\n',
      truncated: false,
    });
  });

  it('fails with the Qualys code when the scan cannot be fetched', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleError('15003', 'Unable to fetch: No scan with ref exists in state FINISHED'))
    );
    await expect(runAction('getScanResults', ctx, { scanRef: REF })).rejects.toThrow(
      'getScanResults failed: Qualys error 15003: Unable to fetch: No scan with ref exists in state FINISHED'
    );
  });
});

describe('cancelScan', () => {
  it('requests the cancel with exactly one request and returns the Qualys message', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(answer(simpleReturn('Scan cancelled')));
    const result = await runAction('cancelScan', ctx, { scanRef: REF });
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      params: { action: 'cancel' },
      data: 'scan_ref=scan%2F1765790000.12345',
    });
    expect(result).toEqual({ outcome: 'requested', scanRef: REF, message: 'Scan cancelled' });
  });

  it('skips with the Qualys message when no scan with the scanRef can be cancelled', async () => {
    const ctx = mockCtx();
    const qualysText = `Unable to cancel: No scan with ref ${REF} exists in state SUBMITTED or QUEUED or RUNNING.`;
    ctx.client.request.mockResolvedValue(answer(simpleError('15000', qualysText)));
    const result = await runAction('cancelScan', ctx, { scanRef: REF });
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ outcome: 'skipped', scanRef: REF, message: qualysText });
  });

  it('fails with the Qualys code and text of any other refusal', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(
      answer(simpleError('1905', 'parameter scan_ref has invalid value'))
    );
    await expect(runAction('cancelScan', ctx, { scanRef: REF })).rejects.toThrow(
      'cancelScan failed: Qualys error 1905: parameter scan_ref has invalid value'
    );
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });

  it('fails on an answer that is not a SIMPLE_RETURN', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValue(answer(scanList()));
    await expect(runAction('cancelScan', ctx, { scanRef: REF })).rejects.toThrow(
      'cancelScan failed: expected SIMPLE_RETURN from Qualys, got SCAN_LIST_OUTPUT.'
    );
  });
});
