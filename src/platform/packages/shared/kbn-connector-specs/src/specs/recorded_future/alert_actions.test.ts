/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  API,
  describeLeanCases,
  httpError,
  mockClient,
  ok,
  parse,
  run,
  sentGetUrl,
} from './test_helpers';

describe('searchAlerts', () => {
  it('sends the filters as query parameters with the summary fields and returns the page', async () => {
    const page = { data: [{ id: '5PqsAw' }], counts: { returned: 1, total: 42 } };
    mockClient.get.mockResolvedValue(ok(page));

    const result = await run('searchAlerts', {
      alertRule: 'rule-1',
      statusInPortal: 'Flag for Tuning',
      triggered: '[-24h,]',
      limit: 50,
      from: 50,
      direction: 'asc',
    });

    expect(sentGetUrl()).toBe(
      `${API}/alert/v3?alertRule=rule-1&statusInPortal=Flag+for+Tuning&triggered=%5B-24h,%5D&limit=50&from=50&direction=asc&fields=id,title,type,review,rule,url,log`
    );
    expect(result).toEqual(page);
  });

  it('sends the fields the caller names instead of the summary', async () => {
    mockClient.get.mockResolvedValue(ok({ data: [], counts: { returned: 0, total: 0 } }));

    await run('searchAlerts', { limit: 1, fields: 'id,hits' });

    expect(sentGetUrl()).toBe(`${API}/alert/v3?limit=1&fields=id,hits`);
  });

  it.each([
    [{ from: 990, limit: 10 }, true],
    [{ from: 991, limit: 10 }, false],
    [{ from: 991 }, false],
    [{ from: 999, limit: 1 }, true],
    [{ from: 1000, limit: 1 }, false],
    [{ limit: 1000 }, true],
    [{ from: 0 }, false],
  ])('applies the 1000 result window to %j', (input, valid) => {
    expect(parse('searchAlerts', input).success).toBe(valid);
  });
});

describe('getAlert', () => {
  it('requests the alert by its encoded id with the chosen fields', async () => {
    const alert = { data: { id: '5PqsAw', review: { status_in_portal: 'New' } } };
    mockClient.get.mockResolvedValue(ok(alert));

    const result = await run('getAlert', { alertId: '5Pq/sAw', fields: 'id,review' });

    expect(sentGetUrl()).toBe(`${API}/alert/v3/5Pq%2FsAw?fields=id,review`);
    expect(result).toEqual(alert);
  });

  it('leaves out hits and triggered_by when no fields are given', async () => {
    mockClient.get.mockResolvedValue(ok({ data: { id: '5PqsAw' } }));

    await run('getAlert', { alertId: '5PqsAw' });

    expect(sentGetUrl()).toBe(
      `${API}/alert/v3/5PqsAw?fields=id,title,type,review,rule,url,log,ai_insights,enriched_entities,owner_organisation_details`
    );
  });

  it('throws the vendor error for an unknown alert', async () => {
    mockClient.get.mockRejectedValue(httpError(404, { message: 'Not found' }));

    await expect(run('getAlert', { alertId: 'nope' })).rejects.toMatchObject({
      response: { status: 404 },
    });
  });
});

describe('searchAlertRules', () => {
  it('searches the rules by name', async () => {
    const rules = { data: { results: [{ id: 'r1', title: 'Leaked Credentials' }] } };
    mockClient.get.mockResolvedValue(ok(rules));

    const result = await run('searchAlertRules', { freetext: 'Leaked', limit: 5 });

    expect(sentGetUrl()).toBe(`${API}/alert/v2/rule?freetext=Leaked&limit=5`);
    expect(result).toEqual(rules);
  });
});

describe('updateAlertStatus', () => {
  const alerts = [
    { id: 'a1', statusInPortal: 'Resolved', note: 'False positive' },
    { id: 'a2', assignee: 'analyst@example.com' },
  ];

  it('posts the alerts as a JSON array and returns the updated alerts', async () => {
    const response = { success: [{ id: 'a1' }, { id: 'a2' }], error: [] };
    mockClient.post.mockResolvedValue(ok(response));

    const result = await run('updateAlertStatus', { alerts });

    expect(mockClient.post).toHaveBeenCalledWith('https://api.recordedfuture.com/alert/v2/update', [
      { id: 'a1', statusInPortal: 'Resolved', note: 'False positive' },
      { id: 'a2', assignee: 'analyst@example.com' },
    ]);
    expect(result).toEqual(response);
  });

  it('fails naming each alert that was not updated and the ones that were', async () => {
    mockClient.post.mockResolvedValue(
      ok({
        success: [{ id: 'a1' }],
        error: [{ id: 'a2', reason: 'Invalid assignee', statusCode: 400 }],
      })
    );

    await expect(run('updateAlertStatus', { alerts })).rejects.toThrow(
      'updateAlertStatus could not update 1 alert(s): a2: Invalid assignee (400). Updated: a1.'
    );
  });

  it('rejects an alert entry without any change', () => {
    expect(parse('updateAlertStatus', { alerts: [{ id: 'a1' }] }).success).toBe(false);
  });

  it('never sends the deprecated status field', () => {
    const result = parse('updateAlertStatus', {
      alerts: [{ id: 'a1', status: 'dismiss', note: 'x' }],
    });
    expect(result.success && result.data).toEqual({ alerts: [{ id: 'a1', note: 'x' }] });
  });
});

describe('updateAlertStatus repeat calls', () => {
  it('sends a status the alert already has as is and returns the vendor success, on every repeat call', async () => {
    mockClient.post.mockResolvedValue(ok({ success: [{ id: '5PqsAw' }], error: [] }));
    const input = { alerts: [{ id: '5PqsAw', statusInPortal: 'Resolved' }] };

    await run('updateAlertStatus', input);
    const second = await run('updateAlertStatus', input);

    expect(second).toEqual({ success: [{ id: '5PqsAw' }], error: [] });
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.post).toHaveBeenNthCalledWith(
      2,
      'https://api.recordedfuture.com/alert/v2/update',
      [{ id: '5PqsAw', statusInPortal: 'Resolved' }]
    );
  });

  it('fails with no updated alert when every alert is refused', async () => {
    mockClient.post.mockResolvedValue(
      ok({ success: [], error: [{ id: 'nope', reason: 'Alert not found', statusCode: 404 }] })
    );

    await expect(
      run('updateAlertStatus', { alerts: [{ id: 'nope', statusInPortal: 'Resolved' }] })
    ).rejects.toThrow(
      'updateAlertStatus could not update 1 alert(s): nope: Alert not found (404). Updated: none.'
    );
  });
});

describe('blank filters', () => {
  it.each([{ freetext: '   ' }, { assignee: ' ' }, { alertRule: '\t' }, { triggered: '  ' }])(
    'rejects the whitespace-only filter %j instead of sending it',
    (input) => {
      const result = parse('searchAlerts', input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].code).toBe('too_small');
    }
  );

  it('trims a padded filter before it is sent', async () => {
    mockClient.get.mockResolvedValue(ok({ data: [], counts: { returned: 0, total: 0 } }));

    await run('searchAlerts', { freetext: '  ransomware  ', limit: 1 });

    expect(sentGetUrl()).toBe(
      `${API}/alert/v3?freetext=ransomware&limit=1&fields=id,title,type,review,rule,url,log`
    );
  });
});

describe('alert ids in the URL path', () => {
  it.each([
    ['getAlert', { alertId: '..' }],
    ['getPlaybookAlert', { playbookAlertId: '.' }],
    ['updatePlaybookAlert', { playbookAlertId: '..', status: 'Resolved' }],
  ])('%s rejects a dot segment id', (action, input) => {
    const result = parse(action, input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe('Must not be . or ..');
  });
});

describe('searchAlerts window', () => {
  it('counts the default limit of 10 against the 1000 alert window', () => {
    expect(parse('searchAlerts', { from: 990 }).success).toBe(true);
    expect(parse('searchAlerts', { from: 991 }).success).toBe(false);
  });
});

describeLeanCases('searchAlerts', [
  { input: {}, valid: true },
  { input: { statusInPortal: '__not_in_enum__' }, valid: false },
  { input: { limit: 0 }, valid: false },
  { input: { limit: 'not-a-number' }, valid: false },
]);

describeLeanCases('getAlert', [
  { input: { alertId: 'x' }, valid: true },
  { input: {}, valid: false },
  { input: { alertId: '' }, valid: false },
]);

describeLeanCases('searchAlertRules', [
  { input: {}, valid: true },
  { input: { limit: 0 }, valid: false },
  { input: { limit: 'not-a-number' }, valid: false },
]);

describeLeanCases('updateAlertStatus', [
  // The generated case passed a string for alerts; the action takes an array of alert changes.
  { input: { alerts: [{ id: 'x', note: 'x' }] }, valid: true },
  { input: {}, valid: false },
]);
