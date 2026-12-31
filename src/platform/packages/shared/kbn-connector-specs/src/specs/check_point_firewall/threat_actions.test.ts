/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, commandCalls, parse, replies, run } from './test_helpers';

describe('addThreatIndicator', () => {
  it('sends one observable keyed by the observable type and returns the task id', async () => {
    replies({ 'task-id': 't-1' });
    await expect(
      run('addThreatIndicator', {
        name: 'soar-ioc',
        observableType: 'mail-to',
        observableValue: 'bad@example.com',
        action: 'Detect',
        confidence: 'medium',
        severity: 'low',
        product: 'AV',
        comments: 'SOC',
      })
    ).resolves.toEqual({ 'task-id': 't-1' });
    expect(commandCalls()).toEqual([
      [
        `${API}/add-threat-indicator`,
        {
          name: 'soar-ioc',
          action: 'Detect',
          comments: 'SOC',
          observables: [
            {
              name: 'soar-ioc',
              'mail-to': 'bad@example.com',
              confidence: 'medium',
              severity: 'low',
              product: 'AV',
            },
          ],
        },
      ],
    ]);
  });

  it('sends confidence high, severity high and product AV when they are not given', async () => {
    replies({ 'task-id': 't-2' });
    await run('addThreatIndicator', {
      name: 'n',
      observableType: 'mail-to',
      observableValue: 'a@example.com',
    });
    expect(commandCalls()[0][1]).toEqual({
      name: 'n',
      observables: [
        {
          name: 'n',
          'mail-to': 'a@example.com',
          confidence: 'high',
          severity: 'high',
          product: 'AV',
        },
      ],
    });
  });

  it.each(['ip-address', 'domain', 'url', 'md5', 'sha1', 'sha256', 'mail-to'])(
    'accepts the observable type %s',
    (observableType) => {
      expect(
        parse('addThreatIndicator', { name: 'n', observableType, observableValue: 'v' }).success
      ).toBe(true);
    }
  );

  it.each(['ip', 'IP-Address', 'name', 'confidence', 'mail to', '', 'a/b'])(
    'rejects the observable type %j',
    (observableType) => {
      expect(
        parse('addThreatIndicator', { name: 'n', observableType, observableValue: 'v' }).success
      ).toBe(false);
    }
  );

  it('accepts only the documented confidence and severity values', () => {
    const base = { name: 'n', observableType: 'url', observableValue: 'v' };
    for (const level of ['low', 'medium', 'high', 'critical']) {
      expect(parse('addThreatIndicator', { ...base, confidence: level }).success).toBe(true);
      expect(parse('addThreatIndicator', { ...base, severity: level }).success).toBe(true);
    }
    for (const level of ['High', 'urgent', '']) {
      expect(parse('addThreatIndicator', { ...base, confidence: level }).success).toBe(false);
      expect(parse('addThreatIndicator', { ...base, severity: level }).success).toBe(false);
    }
  });

  it('accepts only AV and AB as the product', () => {
    const base = { name: 'n', observableType: 'url', observableValue: 'v' };
    expect(parse('addThreatIndicator', { ...base, product: 'AV' }).success).toBe(true);
    expect(parse('addThreatIndicator', { ...base, product: 'AB' }).success).toBe(true);
    expect(parse('addThreatIndicator', { ...base, product: 'av' }).success).toBe(false);
    expect(parse('addThreatIndicator', { ...base, product: 'IPS' }).success).toBe(false);
  });

  it('rejects an action outside Inactive, Ask, Prevent, Detect', () => {
    const base = { name: 'n', observableType: 'mail-to', observableValue: 'v' };
    expect(parse('addThreatIndicator', { ...base, action: 'Accept' }).success).toBe(false);
    for (const action of ['Inactive', 'Ask', 'Prevent', 'Detect']) {
      expect(parse('addThreatIndicator', { ...base, action }).success).toBe(true);
    }
  });

  it('accepts a 4096 character value and rejects 4097', () => {
    const base = { name: 'n', observableType: 'url' };
    expect(
      parse('addThreatIndicator', { ...base, observableValue: 'v'.repeat(4096) }).success
    ).toBe(true);
    expect(
      parse('addThreatIndicator', { ...base, observableValue: 'v'.repeat(4097) }).success
    ).toBe(false);
  });
});

describe('deleteThreatIndicator', () => {
  it('deletes by name', async () => {
    replies({ message: 'OK' });
    await expect(run('deleteThreatIndicator', { name: 'soar-ioc' })).resolves.toEqual({
      message: 'OK',
    });
    expect(commandCalls()).toEqual([[`${API}/delete-threat-indicator`, { name: 'soar-ioc' }]]);
  });

  it('rejects a missing name', () => {
    expect(parse('deleteThreatIndicator', {}).success).toBe(false);
  });
});

describe('listThreatIndicators', () => {
  it('reads one page with a filter', async () => {
    const page = { from: 1, to: 1, total: 1, indicators: [{ name: 'soar-ioc', uid: 'i-1' }] };
    replies(page);
    await expect(
      run('listThreatIndicators', { filter: 'soar-ioc', limit: 10, offset: 20 })
    ).resolves.toEqual(page);
    expect(commandCalls()).toEqual([
      [
        `${API}/show-threat-indicators`,
        { filter: 'soar-ioc', limit: 10, offset: 20, 'details-level': 'standard' },
      ],
    ]);
  });

  it('rejects limit 501', () => {
    expect(parse('listThreatIndicators', { limit: 501 }).success).toBe(false);
  });
});
