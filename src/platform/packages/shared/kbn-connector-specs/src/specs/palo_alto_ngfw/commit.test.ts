/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  expectInputs,
  FIREWALL_CONFIG,
  mockCtx,
  ok,
  panosError,
  PANORAMA_CONFIG,
  runAction,
  sent,
  xml,
} from './test_helpers';

const enqueued = (job: string) =>
  ok(
    `<result><msg><line>Commit job enqueued with jobid ${job}</line></msg><job>${job}</job></result>`
  );

describe('commit', () => {
  it('starts a commit and returns the job id', async () => {
    const ctx = mockCtx([enqueued('42')], FIREWALL_CONFIG);
    const result = await runAction('commit', ctx, {
      description: 'kbn <test>',
      force: true,
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'commit' },
      form: {
        cmd: '<commit><force/><description>kbn &lt;test&gt;</description></commit>',
      },
    });
    expect(result).toMatchObject({
      jobId: '42',
      message: 'Commit job enqueued with jobid 42',
    });
  });

  it('sends a partial commit for the named administrators', async () => {
    const ctx = mockCtx([enqueued('43')]);
    await runAction('commit', ctx, { admins: ['admin', 'kbn'] });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'commit', action: 'partial' },
      form: {
        cmd: '<commit><partial><admin><member>admin</member><member>kbn</member></admin></partial></commit>',
      },
    });
  });

  it('returns jobId null when there is nothing to commit', async () => {
    const ctx = mockCtx([xml('<msg>There are no changes to commit.</msg>', 'success', '19')]);
    await expect(runAction('commit', ctx, {})).resolves.toEqual({
      status: 'success',
      code: '19',
      message: 'There are no changes to commit.',
      jobId: null,
    });
  });

  it('fails on a commit lock', async () => {
    const ctx = mockCtx([panosError('15', 'Commit lock is held')]);
    await expect(runAction('commit', ctx, {})).rejects.toThrow(
      'commit failed: PAN-OS code 15: Commit lock is held'
    );
  });
});

describe('commitStatus and pushStatus', () => {
  it('reads the job by id', async () => {
    const ctx = mockCtx([
      ok(
        '<result><job><id>42</id><status>FIN</status><result>OK</result><progress>100</progress><details><line>Configuration committed successfully</line></details></job></result>'
      ),
    ]);
    await expect(runAction('commitStatus', ctx, { jobId: '42' })).resolves.toEqual({
      job: {
        id: '42',
        status: 'FIN',
        result: 'OK',
        progress: '100',
        details: { line: ['Configuration committed successfully'] },
      },
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'op' },
      form: { cmd: '<show><jobs><id>42</id></jobs></show>' },
    });
  });

  it('throws an unknown job id as an error', async () => {
    const ctx = mockCtx([panosError('13', 'job 99 not found')]);
    await expect(runAction('pushStatus', ctx, { jobId: '99' })).rejects.toThrow(
      'pushStatus failed: PAN-OS code 13: job 99 not found'
    );
  });

  it('refuses pushStatus on a firewall connection before sending', async () => {
    const ctx = mockCtx([], FIREWALL_CONFIG);
    await expect(runAction('pushStatus', ctx, { jobId: '42' })).rejects.toThrow(
      'pushStatus is available on Panorama connections only; no request was sent.'
    );
    expect(ctx.client.request).not.toHaveBeenCalled();
  });

  it('accepts digits only', () => {
    expectInputs('commitStatus', [
      [{ jobId: '42' }, true],
      [{ jobId: '4a' }, false],
      [{ jobId: '1'.repeat(21) }, false],
    ]);
  });
});

describe('pushToDeviceGroup', () => {
  it('pushes the connection device group with its template', async () => {
    const ctx = mockCtx([enqueued('50')], {
      ...PANORAMA_CONFIG,
      template: 'tpl',
    });
    const result = await runAction('pushToDeviceGroup', ctx, {
      serials: ['0079'],
      validateOnly: true,
      description: 'd',
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'commit', action: 'all' },
      form: {
        cmd: '<commit-all><shared-policy><device-group><entry name="dg-lab"><devices><entry name="0079"/></devices></entry></device-group><include-template>yes</include-template><validate-only>yes</validate-only><description>d</description></shared-policy></commit-all>',
      },
    });
    expect(result.jobId).toBe('50');
  });

  it('sends include-template no without a template, or when includeTemplate is false', async () => {
    const ctx = mockCtx([enqueued('51'), enqueued('52')], {
      ...PANORAMA_CONFIG,
      template: 'tpl',
    });
    await runAction('pushToDeviceGroup', ctx, { includeTemplate: false });
    const plain = mockCtx([enqueued('53')]);
    await runAction('pushToDeviceGroup', plain, {});
    expect(sent(ctx)[0].form.cmd).toContain(
      '<entry name="dg-lab"></entry></device-group><include-template>no</include-template>'
    );
    expect(sent(plain)[0].form.cmd).toContain('<include-template>no</include-template>');
  });

  it('always pushes the device group of the connection', () => {
    expectInputs('pushToDeviceGroup', [
      [{}, true],
      [{ deviceGroup: 'other' }, false],
    ]);
  });

  it('treats a template the connector form saved empty as no template', async () => {
    const ctx = mockCtx([enqueued('54')], { ...PANORAMA_CONFIG, template: '' });
    await runAction('pushToDeviceGroup', ctx, {});
    expect(sent(ctx)[0].form.cmd).toContain('<include-template>no</include-template>');
  });

  it('refuses a firewall connection before sending', async () => {
    const ctx = mockCtx([], FIREWALL_CONFIG);
    await expect(runAction('pushToDeviceGroup', ctx, {})).rejects.toThrow(
      'pushToDeviceGroup is available on Panorama connections only'
    );
    expect(ctx.client.request).not.toHaveBeenCalled();
  });
});
