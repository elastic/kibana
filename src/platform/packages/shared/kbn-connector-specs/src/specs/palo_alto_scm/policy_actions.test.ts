/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  OBJECTS,
  OBJECT_ID,
  SECURITY,
  httpError,
  mockClient,
  ok,
  parse,
  refusal,
  run,
  sent,
} from './test_helpers';

const ANY = ['any'];
/** Every list the vendor requires on a rule, matching all traffic. */
const LISTS = {
  from: ANY,
  to: ANY,
  source: ANY,
  destination: ANY,
  sourceUser: ANY,
  application: ANY,
  service: ANY,
  category: ANY,
};

describe('security rules', () => {
  it('lists the pre rulebase by default', async () => {
    mockClient.request.mockResolvedValue(ok({ data: [], total: 0 }));
    await run('listSecurityRules', { folder: 'Shared' });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${SECURITY}/security-rules`,
      params: { position: 'pre', folder: 'Shared' },
    });
  });

  it('creates a rule with position in the query and repeats sent once', async () => {
    mockClient.request.mockResolvedValue(ok({ id: OBJECT_ID }));
    await run('createSecurityRule', {
      position: 'post',
      folder: 'Shared',
      name: 'soar-block',
      action: 'deny',
      ...LISTS,
      destination: ['soar-block-group', 'soar-block-group'],
      disabled: true,
      logEnd: true,
    });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${SECURITY}/security-rules`,
      params: { position: 'post' },
    });
    expect(sent().data).toEqual({
      policy_type: 'Security',
      folder: 'Shared',
      name: 'soar-block',
      action: 'deny',
      from: ANY,
      to: ANY,
      source: ANY,
      destination: ['soar-block-group'],
      source_user: ANY,
      application: ANY,
      service: ANY,
      category: ANY,
      disabled: true,
      log_end: true,
    });
  });

  it('sends negation, profile group and schedule on a replaced rule', async () => {
    mockClient.request.mockResolvedValue(ok({ id: OBJECT_ID }));
    await run('updateSecurityRule', {
      id: OBJECT_ID,
      folder: 'Shared',
      name: 'r',
      action: 'allow',
      ...LISTS,
      source: ['a'],
      negateSource: true,
      negateDestination: false,
      profileGroup: 'best-practice',
      schedule: 'office-hours',
      disabled: false,
    });
    expect(sent().data).toMatchObject({
      negate_source: true,
      negate_destination: false,
      profile_setting: { group: ['best-practice'] },
      schedule: 'office-hours',
    });
  });

  it('sends HIP profiles, tenant restrictions, devices and log settings', async () => {
    mockClient.request.mockResolvedValue(ok({ id: OBJECT_ID }));
    await run('updateSecurityRule', {
      id: OBJECT_ID,
      folder: 'Shared',
      name: 'r',
      action: 'allow',
      ...LISTS,
      sourceHip: ['hip-a', 'hip-a'],
      destinationHip: ['hip-b'],
      tenantRestrictions: ['contoso'],
      enabledDevices: ['PA-VM100', 'PA-VM100'],
      disabled: true,
      logSetting: 'Cortex Data Lake',
      logStart: false,
      logEnd: true,
    });
    expect(sent().data).toMatchObject({
      source_hip: ['hip-a'],
      destination_hip: ['hip-b'],
      tenant_restrictions: ['contoso'],
      enabled_devices: [{ name: 'PA-VM100' }],
      log_setting: 'Cortex Data Lake',
      log_start: false,
      log_end: true,
    });
    expect(
      refusal('createSecurityRule', {
        folder: 'Shared',
        name: 'r',
        action: 'allow',
        ...LISTS,
        enabledDevices: ['-bad'],
      })
    ).toMatch(/Invalid string/);
  });

  it('replaces a rule by id without a position', async () => {
    mockClient.request.mockResolvedValue(ok({ id: OBJECT_ID }));
    await run('updateSecurityRule', {
      id: OBJECT_ID,
      folder: 'Shared',
      name: 'r',
      action: 'allow',
      ...LISTS,
      disabled: true,
    });
    expect(sent()).toMatchObject({ method: 'PUT', url: `${SECURITY}/security-rules/${OBJECT_ID}` });
    expect(sent().params).toBeUndefined();
    expect(sent().data.disabled).toBe(true);
    expect(
      refusal('updateSecurityRule', {
        id: OBJECT_ID,
        folder: 'Shared',
        name: 'r',
        action: 'allow',
        ...LISTS,
        disabled: true,
        position: 'pre',
      })
    ).toMatch(/Unrecognized key/);
  });

  it('refuses a rule without a required list or with an empty one', () => {
    const withoutSource: Record<string, unknown> = { ...LISTS };
    delete withoutSource.source;
    const path = (name: string, input: Record<string, unknown>) =>
      parse(name, input).error?.issues[0]?.path;
    const rule = { folder: 'Shared', name: 'r', action: 'allow' };
    expect(
      path('updateSecurityRule', { id: OBJECT_ID, ...rule, ...withoutSource, disabled: true })
    ).toEqual(['source']);
    expect(path('createSecurityRule', { ...rule, ...LISTS, service: [] })).toEqual(['service']);
  });

  it('requires disabled on an update only', () => {
    const rule = { folder: 'Shared', name: 'r', action: 'allow', ...LISTS };
    expect(
      parse('updateSecurityRule', { id: OBJECT_ID, ...rule }).error?.issues.map(({ path }) => path)
    ).toEqual([['disabled']]);
    expect(parse('createSecurityRule', rule).success).toBe(true);
  });

  it('refuses an action outside the vendor list and deletes by id', async () => {
    expect(
      refusal('createSecurityRule', { folder: 'Shared', name: 'r', action: 'block', ...LISTS })
    ).toMatch(/Invalid option/);
    mockClient.request.mockResolvedValue(ok({}));
    await run('deleteSecurityRule', { id: OBJECT_ID });
    expect(sent()).toMatchObject({
      method: 'DELETE',
      url: `${SECURITY}/security-rules/${OBJECT_ID}`,
    });
  });
});

describe('URL categories', () => {
  it('creates a URL List category by default and replaces it by id', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await run('createUrlCategory', {
      folder: 'Shared',
      name: 'soar-urls',
      list: ['bad.example.com'],
    });
    await run('updateUrlCategory', {
      id: OBJECT_ID,
      folder: 'Shared',
      name: 'soar-urls',
      type: 'Category Match',
      list: ['malware'],
    });
    expect(sent(0)).toMatchObject({
      method: 'POST',
      url: `${SECURITY}/url-categories`,
      data: { folder: 'Shared', name: 'soar-urls', type: 'URL List', list: ['bad.example.com'] },
    });
    expect(sent(1)).toMatchObject({
      method: 'PUT',
      url: `${SECURITY}/url-categories/${OBJECT_ID}`,
      data: { type: 'Category Match', list: ['malware'] },
    });
  });

  it('requires type and a list with an entry on an update', async () => {
    const category = { id: OBJECT_ID, folder: 'Shared', name: 'soar-urls' };
    expect(parse('updateUrlCategory', category).error?.issues.map(({ path }) => path)).toEqual([
      ['type'],
      ['list'],
    ]);
    expect(refusal('updateUrlCategory', { ...category, type: 'URL List', list: [] })).toMatch(
      /Too small/
    );
  });

  it('lists custom and predefined categories', async () => {
    mockClient.request.mockResolvedValue(ok([{ value: 'malware', type: 'predefined' }]));
    await run('listCustomUrlCategories', { folder: 'Shared', limit: 5 });
    await expect(run('listUrlCategories', { folder: 'Shared' })).resolves.toEqual([
      { value: 'malware', type: 'predefined' },
    ]);
    expect(sent(0)).toMatchObject({
      url: `${SECURITY}/url-categories`,
      params: { folder: 'Shared', limit: 5 },
    });
    expect(sent(1)).toMatchObject({
      url: `${SECURITY}/url-filtering-categories`,
      params: { folder: 'Shared' },
    });
  });

  it('deletes by id and surfaces a 404', async () => {
    mockClient.request.mockRejectedValue(
      httpError(404, { _errors: [{ code: 'E005', message: 'Object Not Present' }] })
    );
    await expect(run('deleteUrlCategory', { id: OBJECT_ID })).rejects.toThrow(
      'deleteUrlCategory: 404 Object Not Present'
    );
  });
});

describe('quarantined devices', () => {
  it('quarantines with host_id and serial_number in the body', async () => {
    mockClient.request.mockResolvedValue(ok({ host_id: 'h1', serial_number: 's1' }));
    await run('quarantineHost', { hostId: 'h1', serialNumber: 's1' });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${OBJECTS}/quarantined-devices`,
      data: { host_id: 'h1', serial_number: 's1' },
    });
  });

  it('lists and releases with host_id in the query', async () => {
    mockClient.request.mockResolvedValue(ok([]));
    await run('listQuarantinedDevices', { hostId: 'h1' });
    await run('releaseQuarantinedHost', { hostId: 'h1' });
    expect(sent(0)).toMatchObject({ method: 'GET', params: { host_id: 'h1' } });
    expect(sent(1)).toMatchObject({
      method: 'DELETE',
      url: `${OBJECTS}/quarantined-devices`,
      params: { host_id: 'h1' },
    });
  });

  it('refuses a blank host id', () => {
    expect(refusal('releaseQuarantinedHost', { hostId: '  ' })).toMatch(/Too small/);
  });
});
