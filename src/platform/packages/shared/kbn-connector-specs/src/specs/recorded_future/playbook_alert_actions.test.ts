/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, describeLeanCases, mockClient, ok, parse, run } from './test_helpers';

const PLAYBOOK = `${API}/playbook-alert`;
const okStatus = { status_code: 'Ok', status_message: 'Playbook alert single lookup successful.' };

describe('searchPlaybookAlerts', () => {
  it('posts the filters and the offset cursor and returns the page', async () => {
    const page = {
      data: [{ playbook_alert_id: 'task:1' }],
      counts: { returned: 1, total: 3 },
      next_offset: 'n2',
    };
    mockClient.post.mockResolvedValue(ok(page));
    const input = {
      category: ['domain_abuse', 'malware_report'],
      statuses: ['New', 'InProgress'],
      priority: ['High'],
      created_range: { from: '2026-01-01T00:00:00Z', until: '2026-01-31T23:59:59+01:00' },
      order_by: 'created',
      direction: 'desc',
      limit: 25,
      offset: 'n1',
    };

    const result = await run('searchPlaybookAlerts', input);

    expect(mockClient.post).toHaveBeenCalledWith(`${PLAYBOOK}/search`, input);
    expect(result).toEqual(page);
  });

  it('fails on status_code Error inside a 200 response', async () => {
    mockClient.post.mockResolvedValue(
      ok({ status: { status_code: 'Error', status_message: 'Invalid search filter' } })
    );

    await expect(run('searchPlaybookAlerts', { limit: 5 })).rejects.toThrow(
      'searchPlaybookAlerts failed: Invalid search filter'
    );
  });

  it('never sends the deprecated from field', () => {
    const result = parse('searchPlaybookAlerts', { from: 10, limit: 5 });
    expect(result.success && result.data).toEqual({ limit: 5 });
  });

  it('accepts a limit of 500 and rejects 501, below the vendor maximum of 10000', () => {
    expect(parse('searchPlaybookAlerts', { limit: 500 }).success).toBe(true);
    const rejected = parse('searchPlaybookAlerts', { limit: 501 });
    expect(rejected.success).toBe(false);
    expect(rejected.error?.issues).toEqual([
      expect.objectContaining({ code: 'too_big', maximum: 500, path: ['limit'] }),
    ]);
  });
});

describe('getPlaybookAlert', () => {
  it('returns the common preview when no category is given', async () => {
    const preview = { status: okStatus, data: { playbook_alert_id: 'task:1', status: 'New' } };
    mockClient.get.mockResolvedValue(ok(preview));

    const result = await run('getPlaybookAlert', { playbookAlertId: 'task:1' });

    expect(mockClient.get).toHaveBeenCalledWith(`${PLAYBOOK}/common/task%3A1`);
    expect(mockClient.post).not.toHaveBeenCalled();
    expect(result).toEqual(preview);
  });

  it.each([
    ['domain_abuse', 'domain_abuse'],
    ['cyber_vulnerability', 'vulnerability'],
    ['dark_web', 'dark_web_brand'],
    ['socmed_impersonation', 'social_media_impersonation'],
    ['malware_report', 'malware_report'],
  ])('posts category %s to the %s detail route in one request', async (category, route) => {
    mockClient.post.mockResolvedValue(ok({ status: okStatus, data: {} }));

    await run('getPlaybookAlert', { playbookAlertId: 'task:1', category });

    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(mockClient.post).toHaveBeenCalledWith(`${PLAYBOOK}/${route}/task%3A1`, {});
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('sends the requested panels in the body', async () => {
    mockClient.post.mockResolvedValue(ok({ status: okStatus, data: { panel_status: {} } }));

    await run('getPlaybookAlert', {
      playbookAlertId: 'task:1',
      category: 'domain_abuse',
      panels: ['status', 'dns'],
    });

    expect(mockClient.post).toHaveBeenCalledWith(`${PLAYBOOK}/domain_abuse/task%3A1`, {
      panels: ['status', 'dns'],
    });
  });

  it('fails on status_code Error inside a 200 response', async () => {
    mockClient.get.mockResolvedValue(
      ok({ status: { status_code: 'Error', status_message: 'Alert not found' } })
    );

    await expect(run('getPlaybookAlert', { playbookAlertId: 'task:9' })).rejects.toThrow(
      'getPlaybookAlert failed: Alert not found'
    );
  });

  it('accepts a Playbook Alert id of 128 characters and rejects a longer one', () => {
    expect(parse('getPlaybookAlert', { playbookAlertId: 'x'.repeat(128) }).success).toBe(true);
    expect(parse('getPlaybookAlert', { playbookAlertId: 'x'.repeat(129) }).success).toBe(false);
  });

  it('rejects panels without a category', () => {
    expect(parse('getPlaybookAlert', { playbookAlertId: 'task:1', panels: ['dns'] }).success).toBe(
      false
    );
  });
});

describe('updatePlaybookAlert', () => {
  it('puts only the given changes and returns the vendor status', async () => {
    mockClient.put.mockResolvedValue(ok(okStatus));

    const result = await run('updatePlaybookAlert', {
      playbookAlertId: 'task:1',
      status: 'Resolved',
      reopen: 'SignificantUpdates',
      log_entry: 'Takedown requested',
    });

    expect(mockClient.put).toHaveBeenCalledWith(`${PLAYBOOK}/common/task%3A1`, {
      status: 'Resolved',
      reopen: 'SignificantUpdates',
      log_entry: 'Takedown requested',
    });
    expect(result).toEqual(okStatus);
  });

  it('fails on status_code Error inside a 200 response', async () => {
    mockClient.put.mockResolvedValue(
      ok({ status_code: 'Error', status_message: 'Invalid status' })
    );

    await expect(
      run('updatePlaybookAlert', { playbookAlertId: 'task:1', status: 'InProgress' })
    ).rejects.toThrow('updatePlaybookAlert failed: Invalid status');
  });

  it.each([
    [{ status: 'Dismissed', reopen: 'Never' }, true],
    [{ status: 'Resolved', reopen: 'Never' }, true],
    [{ status: 'Resolved', reopen: 'SignificantUpdates' }, true],
    [{ status: 'Dismissed', reopen: 'SignificantUpdates' }, false],
    [{ status: 'New', reopen: 'Never' }, false],
    [{ reopen: 'Never' }, false],
    [{}, false],
  ])('validates the change %j', (changes, valid) => {
    expect(parse('updatePlaybookAlert', { playbookAlertId: 'task:1', ...changes }).success).toBe(
      valid
    );
  });

  it('accepts a log entry of 5000 characters and rejects a longer one', () => {
    const base = { playbookAlertId: 'task:1' };
    expect(parse('updatePlaybookAlert', { ...base, log_entry: 'x'.repeat(5000) }).success).toBe(
      true
    );
    expect(parse('updatePlaybookAlert', { ...base, log_entry: 'x'.repeat(5001) }).success).toBe(
      false
    );
  });
});

describe('updatePlaybookAlert repeat calls', () => {
  it('sends the same status again and returns the vendor Ok, without reading the alert first', async () => {
    const body = { status: { status_code: 'Ok', status_message: 'Playbook alert updated' } };
    mockClient.put.mockResolvedValue(ok(body));
    const input = { playbookAlertId: 'task:abc123', status: 'Resolved' };

    await run('updatePlaybookAlert', input);
    const second = await run('updatePlaybookAlert', input);

    expect(second).toEqual(body);
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.put).toHaveBeenNthCalledWith(
      2,
      'https://api.recordedfuture.com/playbook-alert/common/task%3Aabc123',
      { status: 'Resolved' }
    );
  });
});

describeLeanCases('searchPlaybookAlerts', [
  { input: {}, valid: true },
  { input: { category: ['__not_in_enum__'] }, valid: false },
  { input: { limit: 0 }, valid: false },
  { input: { limit: 'not-a-number' }, valid: false },
]);

describeLeanCases('getPlaybookAlert', [
  { input: { playbookAlertId: 'x' }, valid: true },
  { input: {}, valid: false },
  { input: { playbookAlertId: '' }, valid: false },
  {
    input: { playbookAlertId: 'x', category: '__not_in_enum__' },
    valid: false,
  },
]);

describeLeanCases('updatePlaybookAlert', [
  { input: { playbookAlertId: 'x', status: 'New' }, valid: true },
  { input: { status: 'New' }, valid: false },
  { input: { playbookAlertId: '', status: 'New' }, valid: false },
  {
    input: { playbookAlertId: 'x', status: '__not_in_enum__' },
    valid: false,
  },
  {
    input: { playbookAlertId: 'x', status: 'New', log_entry: 'x'.repeat(5001) },
    valid: false,
  },
]);
