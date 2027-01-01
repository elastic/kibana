/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API_URL, inputError, mockCtx, runAction, sentRequest } from './test_helpers';

const PAGE = {
  meta: { limit: 20, offset: 0, next: null, total_count: 1 },
  objects: [{ id: 1001 }],
};

describe('searchIntelligence', () => {
  it('sends each filter under its ThreatStream query key and returns the page', async () => {
    const ctx = mockCtx(PAGE);
    await expect(
      runAction('searchIntelligence', ctx, {
        value: 'evil',
        valueMatch: 'contains',
        type: 'domain',
        itype: 'mal_domain',
        minConfidence: 80,
        status: 'active',
        tlp: 'red,amber',
        threatType: 'malware',
        feedId: 0,
        orderBy: '-modified_ts',
        limit: 50,
        offset: 100,
      })
    ).resolves.toEqual(PAGE);
    expect(sentRequest(ctx)).toEqual({
      method: 'GET',
      url: `${API_URL}/api/v2/intelligence/`,
      headers: { Accept: 'application/json' },
      params: {
        ['value__contains']: 'evil',
        type: 'domain',
        itype: 'mal_domain',
        ['confidence__gte']: 80,
        status: 'active',
        tlp: 'red,amber',
        threat_type: 'malware',
        feed_id: 0,
        order_by: '-modified_ts',
        limit: 50,
        offset: 100,
      },
    });
  });

  it('matches the value exactly by default and with startswith on request', async () => {
    const exact = mockCtx(PAGE);
    await runAction('searchIntelligence', exact, { value: '198.51.100.7' });
    expect(sentRequest(exact).params).toEqual({ value: '198.51.100.7' });
    const prefix = mockCtx(PAGE);
    await runAction('searchIntelligence', prefix, { value: '198.51', valueMatch: 'startswith' });
    expect(sentRequest(prefix).params).toEqual({ ['value__startswith']: '198.51' });
  });

  it('sends an advanced query as q', async () => {
    const ctx = mockCtx(PAGE);
    await runAction('searchIntelligence', ctx, { query: '(type=ip AND confidence>=80)' });
    expect(sentRequest(ctx).params).toEqual({ q: '(type=ip AND confidence>=80)' });
  });

  it('refuses inputs ThreatStream cannot combine', () => {
    expect(inputError('searchIntelligence', { query: 'type=ip', type: 'ip' })).toBe(
      'query cannot be combined with the other filters.'
    );
    expect(inputError('searchIntelligence', { valueMatch: 'contains' })).toBe(
      'valueMatch needs value.'
    );
    expect(inputError('searchIntelligence', { value: 'ab', valueMatch: 'contains' })).toBe(
      'valueMatch contains needs a value of at least 3 characters.'
    );
    expect(inputError('searchIntelligence', { limit: 100 })).toBeUndefined();
    expect(inputError('searchIntelligence', { limit: 101 })).toBeDefined();
    expect(inputError('searchIntelligence', { query: 'q'.repeat(4001) })).toBeDefined();
    expect(inputError('searchIntelligence', { itype: 'i'.repeat(64) })).toBeUndefined();
    expect(inputError('searchIntelligence', { itype: 'i'.repeat(65) })).toBeDefined();
  });
});

describe('getIndicatorReputation', () => {
  it('asks for active records of the exact value', async () => {
    const ctx = mockCtx(PAGE);
    await expect(
      runAction('getIndicatorReputation', ctx, { value: '198.51.100.7', type: 'ip' })
    ).resolves.toEqual(PAGE);
    expect(sentRequest(ctx)).toMatchObject({
      method: 'GET',
      url: `${API_URL}/api/v2/intelligence/`,
      params: { value: '198.51.100.7', type: 'ip', status: 'active' },
    });
  });

  it('drops the status filter when includeInactive is true', async () => {
    const ctx = mockCtx(PAGE);
    await runAction('getIndicatorReputation', ctx, {
      value: 'evil.example.com',
      includeInactive: true,
    });
    expect(sentRequest(ctx).params).toEqual({ value: 'evil.example.com' });
  });

  it('requires a value', () => {
    expect(inputError('getIndicatorReputation', {})).toBeDefined();
    expect(inputError('getIndicatorReputation', { value: '   ' })).toBeDefined();
  });
});

describe('getObservable', () => {
  it('filters the intelligence list by id and accepts a numeric string', async () => {
    const ctx = mockCtx(PAGE);
    await expect(runAction('getObservable', ctx, { id: '1001' })).resolves.toEqual(PAGE);
    expect(sentRequest(ctx)).toMatchObject({
      method: 'GET',
      url: `${API_URL}/api/v2/intelligence/`,
      params: { id: 1001 },
    });
    expect(inputError('getObservable', { id: 'abc' })).toBeDefined();
    expect(inputError('getObservable', { id: 0 })).toBeDefined();
  });

  it('keeps only the observable asked for when ThreatStream ignores the id filter', async () => {
    const meta = { limit: 20, offset: 0, next: null, total_count: 3 };
    const others = [{ id: 1 }, { id: 2 }];
    const found = mockCtx({
      meta,
      objects: [...others, { id: '1001', value: 'evil.example.com' }],
    });
    await expect(runAction('getObservable', found, { id: 1001 })).resolves.toEqual({
      meta,
      objects: [{ id: '1001', value: 'evil.example.com' }],
    });
    const missing = mockCtx({ meta, objects: others });
    await expect(runAction('getObservable', missing, { id: 1001 })).resolves.toEqual({
      meta,
      objects: [],
    });
  });

  it('returns the empty objects list ThreatStream answers for an unknown id', async () => {
    const empty = { meta: { limit: 20, offset: 0, next: null, total_count: 0 }, objects: [] };
    const ctx = mockCtx(empty);
    await expect(runAction('getObservable', ctx, { id: 999999 })).resolves.toEqual(empty);
    expect(sentRequest(ctx).params).toEqual({ id: 999999 });
  });
});

describe('importObservables', () => {
  const observables = [
    { value: '198.51.100.7', type: 'ip', itype: 'mal_ip' },
    { value: 'evil.example.com', type: 'domain', itype: 'mal_domain' },
  ];

  it('creates an import session by default, the values one per line in datatext', async () => {
    const session = { import_session_id: '482', job_id: 'abc', success: true };
    const ctx = mockCtx(session, 202);
    await expect(
      runAction('importObservables', ctx, {
        observables,
        threatType: 'malware',
        confidence: 70,
        tlp: 'amber',
        tags: [{ name: 'case-1', tlp: 'red' }],
        expirationTs: '2027-01-26T00:00:00Z',
      })
    ).resolves.toEqual(session);
    const request = sentRequest(ctx);
    expect(request).toMatchObject({
      method: 'POST',
      url: `${API_URL}/api/v2/intelligence/import/`,
    });
    const form = request.data as FormData;
    expect(Object.fromEntries(form.entries())).toEqual({
      datatext: '198.51.100.7\nevil.example.com',
      classification: 'private',
      threat_type: 'malware',
      confidence: '70',
      tlp: 'amber',
      expiration_ts: '2027-01-26T00:00:00Z',
      tags: '[{"name":"case-1","tlp":"red"}]',
    });
  });

  it('activates at once with requireApproval false, one object per observable under its type key', async () => {
    const ctx = mockCtx('', 202);
    await expect(
      runAction('importObservables', ctx, {
        observables: [
          ...observables,
          { value: 'a@example.com', type: 'email', itype: 'mal_email' },
        ],
        requireApproval: false,
        classification: 'public',
        confidence: 90,
        tags: [{ name: 'case-1' }],
      })
    ).resolves.toEqual({ status: 202, response: '' });
    expect(sentRequest(ctx)).toMatchObject({
      method: 'PATCH',
      url: `${API_URL}/api/v2/intelligence/`,
      data: {
        meta: { classification: 'public', confidence: 90, tags: [{ name: 'case-1' }] },
        objects: [
          { srcip: '198.51.100.7', itype: 'mal_ip' },
          { domain: 'evil.example.com', itype: 'mal_domain' },
          { email: 'a@example.com', itype: 'mal_email' },
        ],
      },
    });
  });

  it('enforces the fields each route needs', () => {
    expect(inputError('importObservables', { observables })).toBe(
      'threatType is required when requireApproval is true.'
    );
    expect(
      inputError('importObservables', {
        observables: [{ value: '198.51.100.7', type: 'ip' }],
        requireApproval: false,
      })
    ).toBe('Every observable needs itype when requireApproval is false.');
    expect(
      inputError('importObservables', {
        observables: [{ value: 'x', type: 'string' }],
        threatType: 'apt',
      })
    ).toBeDefined();
    expect(
      inputError('importObservables', {
        observables,
        threatType: 'apt',
        expirationTs: '2027-01-26',
      })
    ).toBeDefined();
  });

  it.each(['\n', '\r', '\r\n'])('refuses a line break (%j) inside a value', (lineBreak) => {
    const value = `198.51.100.7${lineBreak}evil.example.com`;
    const importOf = (observable: string) => ({
      observables: [{ value: observable, type: 'ip', itype: 'mal_ip' }],
      threatType: 'malware',
    });
    expect(inputError('importObservables', importOf(value))).toBe(
      'An observable value cannot contain line breaks.'
    );
    expect(inputError('importObservables', importOf(`198.51.100.7${lineBreak}`))).toBeUndefined();
  });
});

describe('getImportSession', () => {
  it('reads the session by id', async () => {
    const session = { id: 482, status: 'done', numIndicators: 3, numRejected: 1 };
    const ctx = mockCtx(session);
    await expect(runAction('getImportSession', ctx, { id: '482' })).resolves.toEqual(session);
    expect(sentRequest(ctx)).toMatchObject({
      method: 'GET',
      url: `${API_URL}/api/v1/importsession/482/`,
    });
  });
});

describe('updateObservable', () => {
  it('sends only the given fields, tags included, in one PATCH', async () => {
    const ctx = mockCtx({ id: 1001, status: 'falsepos' });
    await runAction('updateObservable', ctx, {
      id: 1001,
      status: 'falsepos',
      confidence: 10,
      tags: [{ name: 'reviewed', tlp: 'red' }],
    });
    expect(sentRequest(ctx)).toMatchObject({
      method: 'PATCH',
      url: `${API_URL}/api/v2/intelligence/1001/`,
      data: { status: 'falsepos', confidence: 10, tags: [{ name: 'reviewed', tlp: 'red' }] },
    });
  });

  it('needs at least one field to change', () => {
    expect(inputError('updateObservable', { id: 1001 })).toBe(
      'Give at least one of status, confidence, expirationTs, tlp or tags.'
    );
    expect(inputError('updateObservable', { id: 1001, confidence: 101 })).toBeDefined();
  });
});
