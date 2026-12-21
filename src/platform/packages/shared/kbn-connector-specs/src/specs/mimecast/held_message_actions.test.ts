/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { answer, API, gatewayFail, inputOf, run, sent } from './test_helpers';

const SECURE_ID = 'eNoVzk0LgjAAgOH_snMJ5UdlR0shRUN2KPInMbcaW8lptpHmFfRfSWsfOT_D9EF4sqm';

const notDone = (action: string, flag: string) =>
  `Mimecast ${action} failed: Mimecast did not ${flag} the message (it may be unknown, not held, or already handled)`;

describe('held message actions', () => {
  it('listHeldMessages sends the filters and page meta and returns the page', async () => {
    const body = {
      meta: { pagination: { pageSize: 2, next: 'tok-2' } },
      data: [{ heldEmails: [{ id: SECURE_ID, subject: 'Invoice', heldReason: 'Policy' }] }],
      fail: [],
    };
    answer(body);
    const result = await run('listHeldMessages', {
      admin: true,
      searchBy: [{ fieldName: 'from', value: 'bad@example.com' }],
      filterBy: [{ fieldName: 'heldGroup', value: 'administrator' }],
      end: '2026-12-11T00:00:00Z',
      pageSize: 2,
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/gateway/find-held-messages`,
      data: {
        meta: { pagination: { pageSize: 2 } },
        data: [
          {
            admin: true,
            end: '2026-12-11T00:00:00+0000',
            searchBy: [{ fieldName: 'from', value: 'bad@example.com' }],
            filterBy: [{ fieldName: 'heldGroup', value: 'administrator' }],
          },
        ],
      },
    });
    expect(result).toEqual(body);
  });

  it('releaseHeldMessage posts the secure id as id', async () => {
    answer({ data: [{ id: SECURE_ID, release: true }], fail: [] });
    const result = await run('releaseHeldMessage', { secureId: SECURE_ID });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/gateway/hold-release`,
      data: { data: [{ id: SECURE_ID }] },
    });
    expect(result).toEqual({ data: [{ id: SECURE_ID, release: true }], fail: [] });
  });

  it('releaseHeldMessage throws the fail[] code of an HTTP 200 answer', async () => {
    answer(gatewayFail('err_held_message_not_found', 'Message not found'));
    await expect(run('releaseHeldMessage', { secureId: SECURE_ID })).rejects.toThrow(
      'Mimecast releaseHeldMessage failed: err_held_message_not_found: Message not found'
    );
  });

  it.each([
    ['release false', { data: [{ id: SECURE_ID, release: false }] }],
    ['no release flag', { data: [{ id: SECURE_ID }] }],
    ['the reject flag only', { data: [{ id: SECURE_ID, reject: true }] }],
    [
      'two entries where only another id has release true',
      {
        data: [
          { id: 'other-id', release: true },
          { id: SECURE_ID, release: false },
        ],
      },
    ],
  ])('releaseHeldMessage throws on an HTTP 200 answer with %s', async (_case, body) => {
    answer({ ...body, fail: [] });
    await expect(run('releaseHeldMessage', { secureId: SECURE_ID })).rejects.toThrow(
      notDone('releaseHeldMessage', 'release')
    );
  });

  it.each([
    ['empty data', { data: [] }],
    ['no data', {}],
  ])('releaseHeldMessage throws that Mimecast returned no result on %s', async (_case, body) => {
    answer({ ...body, fail: [] });
    await expect(run('releaseHeldMessage', { secureId: SECURE_ID })).rejects.toThrow(
      'Mimecast releaseHeldMessage failed: Mimecast returned no result'
    );
  });

  it('releaseHeldMessage throws the fail[] code even when data has release true', async () => {
    answer({
      data: [{ id: SECURE_ID, release: true }],
      fail: [{ errors: [{ code: 'err_release_failed', message: 'Release failed' }] }],
    });
    await expect(run('releaseHeldMessage', { secureId: SECURE_ID })).rejects.toThrow(
      'Mimecast releaseHeldMessage failed: err_release_failed: Release failed'
    );
  });

  it('rejectHeldMessage posts ids, reason and notify', async () => {
    answer({ data: [{ id: SECURE_ID, reject: true }], fail: [] });
    const result = await run('rejectHeldMessage', {
      secureId: SECURE_ID,
      reasonType: 'INAPPROPRIATE COMMUNICATION',
      message: 'Rejected by the SOC',
      notify: true,
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/gateway/hold-reject`,
      data: {
        data: [
          {
            ids: [SECURE_ID],
            reasonType: 'INAPPROPRIATE COMMUNICATION',
            message: 'Rejected by the SOC',
            notify: true,
          },
        ],
      },
    });
    expect(result).toEqual({ data: [{ id: SECURE_ID, reject: true }], fail: [] });
  });

  it.each([
    ['reject false', { data: [{ id: SECURE_ID, reject: false }] }],
    ['the release flag only', { data: [{ id: SECURE_ID, release: true }] }],
  ])('rejectHeldMessage throws on an HTTP 200 answer with %s', async (_case, body) => {
    answer({ ...body, fail: [] });
    await expect(run('rejectHeldMessage', { secureId: SECURE_ID })).rejects.toThrow(
      notDone('rejectHeldMessage', 'reject')
    );
  });

  it('rejectHeldMessage throws the fail[] code even when data has reject true', async () => {
    answer({
      data: [{ id: SECURE_ID, reject: true }],
      fail: [{ errors: [{ code: 'err_reject_failed', message: 'Reject failed' }] }],
    });
    await expect(run('rejectHeldMessage', { secureId: SECURE_ID })).rejects.toThrow(
      'Mimecast rejectHeldMessage failed: err_reject_failed: Reject failed'
    );
  });

  it('rejectHeldMessage throws that Mimecast returned no result on empty data', async () => {
    answer({ data: [], fail: [] });
    await expect(run('rejectHeldMessage', { secureId: SECURE_ID })).rejects.toThrow(
      'Mimecast rejectHeldMessage failed: Mimecast returned no result'
    );
  });

  it.each(['releaseHeldMessage', 'rejectHeldMessage'])(
    '%s accepts a secureId of 2048 characters and refuses 2049, empty and blank',
    (name) => {
      const schema = inputOf(name);
      expect(schema.safeParse({ secureId: 'a'.repeat(2048) }).success).toBe(true);
      expect(schema.safeParse({ secureId: 'a'.repeat(2049) }).success).toBe(false);
      expect(schema.safeParse({ secureId: '' }).success).toBe(false);
      expect(schema.safeParse({ secureId: '   ' }).success).toBe(false);
    }
  );

  it('rejectHeldMessage accepts a message of 4096 characters and refuses 4097 and empty', () => {
    const schema = inputOf('rejectHeldMessage');
    expect(schema.safeParse({ secureId: SECURE_ID, message: 'a'.repeat(4096) }).success).toBe(true);
    expect(schema.safeParse({ secureId: SECURE_ID, message: 'a'.repeat(4097) }).success).toBe(
      false
    );
    expect(schema.safeParse({ secureId: SECURE_ID, message: '' }).success).toBe(false);
  });
});
