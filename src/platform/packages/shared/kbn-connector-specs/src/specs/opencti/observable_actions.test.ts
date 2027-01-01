/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Opencti } from './opencti';
import {
  connection,
  LABEL_ID,
  MARKING_ID,
  OBSERVABLE_ID,
  ok,
  post,
  resetMocksAroundEachTest,
  run,
  sent,
  SHA256,
} from './test_helpers';

const observable = {
  id: OBSERVABLE_ID,
  standard_id: 'ipv4-addr--a9e3a3b4-7c3e-5b8e-9c1e-0f1a2b3c4d5e',
  entity_type: 'IPv4-Addr',
  observable_value: '203.0.113.7',
  x_opencti_score: 75,
  objectLabel: [],
  objectMarking: [],
};

describe('OpenCTI observable actions', () => {
  resetMocksAroundEachTest();

  describe('createObservable', () => {
    it.each([
      ['IPv4-Addr', 'IPv4Addr', '203.0.113.7'],
      ['IPv6-Addr', 'IPv6Addr', '2001:db8::7'],
      ['Domain-Name', 'DomainName', 'bad.example.com'],
      ['Url', 'Url', 'https://bad.example.com/x'],
      ['Email-Addr', 'EmailAddr', 'user@example.com'],
    ])('sends a %s value in the %s argument', async (type, argument, value) => {
      post.mockResolvedValueOnce(ok({ stixCyberObservableAdd: observable }));
      await expect(run('createObservable', { type, value, score: 75 })).resolves.toEqual(
        observable
      );
      expect(sent(0).query).toContain(`${argument}: $${argument}`);
      expect(sent(0).variables).toEqual({ type, [argument]: { value }, x_opencti_score: 75 });
    });

    it('sends a file by its hashes in the StixFile argument, with labels, markings and author', async () => {
      post.mockResolvedValueOnce(ok({ stixCyberObservableAdd: observable }));
      await run('createObservable', {
        type: 'StixFile',
        hashes: [
          { algorithm: 'SHA-256', hash: SHA256 },
          { algorithm: 'MD5', hash: 'e3913063f1ca6e0c321ed6c7ce906949' },
        ],
        description: 'Dropped by the sample',
        labelIds: [LABEL_ID],
        markingIds: [MARKING_ID],
        createdBy: 'f0a1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b',
      });
      expect(sent(0).variables).toEqual({
        type: 'StixFile',
        StixFile: {
          hashes: [
            { algorithm: 'SHA-256', hash: SHA256 },
            { algorithm: 'MD5', hash: 'e3913063f1ca6e0c321ed6c7ce906949' },
          ],
        },
        x_opencti_description: 'Dropped by the sample',
        objectLabel: [LABEL_ID],
        objectMarking: [MARKING_ID],
        createdBy: 'f0a1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b',
      });
    });

    it.each([
      ['a value type without a value', { type: 'IPv4-Addr' }],
      ['a file without hashes', { type: 'StixFile' }],
      [
        'a file with a value',
        { type: 'StixFile', value: 'x.bin', hashes: [{ algorithm: 'SHA-256', hash: SHA256 }] },
      ],
      [
        'hashes on a domain',
        {
          type: 'Domain-Name',
          value: 'a.example',
          hashes: [{ algorithm: 'SHA-256', hash: SHA256 }],
        },
      ],
      [
        'an algorithm spelled SHA256',
        { type: 'StixFile', hashes: [{ algorithm: 'SHA256', hash: SHA256 }] },
      ],
      [
        'a hash whose length does not match the algorithm',
        { type: 'StixFile', hashes: [{ algorithm: 'MD5', hash: SHA256 }] },
      ],
      [
        'a hash that is not hexadecimal',
        { type: 'StixFile', hashes: [{ algorithm: 'MD5', hash: 'z'.repeat(32) }] },
      ],
      [
        'the same algorithm twice',
        {
          type: 'StixFile',
          hashes: [
            { algorithm: 'SHA-256', hash: SHA256 },
            { algorithm: 'SHA-256', hash: SHA256 },
          ],
        },
      ],
      ['a type the connector does not create', { type: 'Mutex', value: 'x' }],
      [
        'a label given by text',
        { type: 'IPv4-Addr', value: '203.0.113.7', labelIds: ['kibana-test'] },
      ],
      [
        'a value over 2048 characters',
        { type: 'Url', value: `https://a.example/${'x'.repeat(2048)}` },
      ],
    ])('refuses %s before any request', (_title, input) => {
      expect(Opencti.actions.createObservable.input.safeParse(input).success).toBe(false);
    });
  });

  describe('getObservables', () => {
    it('asks for 25 items and returns the page', async () => {
      post.mockResolvedValueOnce(
        ok({
          stixCyberObservables: connection([observable], {
            hasNextPage: false,
            endCursor: 'WyJjMSJd',
            globalCount: 1,
          }),
        })
      );
      await expect(run('getObservables', {})).resolves.toEqual({
        observables: [observable],
        nextCursor: null,
        total: 1,
      });
      expect(sent(0).query).toContain('stixCyberObservables(first: $first');
      expect(sent(0).query).toContain('... on StixFile { name hashes { algorithm hash } }');
      expect(sent(0).variables).toEqual({ first: 25 });
    });

    it('sends types as the types argument and compiles the typed filters', async () => {
      post.mockResolvedValueOnce(
        ok({
          stixCyberObservables: connection([], {
            hasNextPage: false,
            endCursor: '',
            globalCount: 0,
          }),
        })
      );
      await run('getObservables', {
        types: ['IPv4-Addr', 'Domain-Name'],
        value: '203.0.113.7',
        search: '203.0.113',
        ids: [OBSERVABLE_ID],
        minScore: 50,
        labels: ['kibana-test'],
        orderBy: 'observable_value',
        orderMode: 'asc',
        first: 10,
        after: 'WyJjMSJd',
      });
      expect(sent(0).variables).toEqual({
        first: 10,
        after: 'WyJjMSJd',
        types: ['IPv4-Addr', 'Domain-Name'],
        search: '203.0.113',
        orderBy: 'observable_value',
        orderMode: 'asc',
        filters: {
          mode: 'and',
          filterGroups: [],
          filters: [
            { key: ['ids'], values: [OBSERVABLE_ID], operator: 'eq', mode: 'or' },
            { key: ['value'], values: ['203.0.113.7'], operator: 'eq', mode: 'or' },
            { key: ['x_opencti_score'], values: [50], operator: 'gte', mode: 'or' },
            { key: ['objectLabel'], values: ['kibana-test'], operator: 'eq', mode: 'or' },
          ],
        },
      });
    });

    it('looks a hash up under every hash algorithm, since value does not match hashes', async () => {
      post.mockResolvedValueOnce(
        ok({
          stixCyberObservables: connection([], {
            hasNextPage: false,
            endCursor: '',
            globalCount: 0,
          }),
        })
      );
      await run('getObservables', { hash: SHA256 });
      expect(sent(0).variables.filters.filters).toEqual([
        {
          key: ['hashes.MD5', 'hashes.SHA-1', 'hashes.SHA-256', 'hashes.SHA-512'],
          values: [SHA256],
          operator: 'eq',
          mode: 'or',
        },
      ]);
    });

    it.each([
      ['an unknown type', { types: ['Mutex'] }],
      ['a hash that is not hexadecimal', { hash: 'not-a-hash' }],
      ['a page size above 50', { first: 51 }],
    ])('refuses %s before any request', (_title, input) => {
      expect(Opencti.actions.getObservables.input.safeParse(input).success).toBe(false);
    });
  });

  describe('updateObservable', () => {
    it('patches the score and the description through stixCyberObservableEdit', async () => {
      const patched = { id: OBSERVABLE_ID, x_opencti_score: 20, x_opencti_description: 'ok' };
      post.mockResolvedValueOnce(ok({ stixCyberObservableEdit: { fieldPatch: patched } }));
      await expect(
        run('updateObservable', { id: OBSERVABLE_ID, score: 20, description: 'ok' })
      ).resolves.toEqual(patched);
      expect(sent(0).query).toContain('stixCyberObservableEdit(id: $id)');
      expect(sent(0).query).toContain('fieldPatch(input: $input)');
      expect(sent(0).variables).toEqual({
        id: OBSERVABLE_ID,
        input: [
          { key: 'x_opencti_score', value: [20] },
          { key: 'x_opencti_description', value: ['ok'] },
        ],
      });
    });

    it('refuses an update with no field to change', () => {
      expect(Opencti.actions.updateObservable.input.safeParse({ id: OBSERVABLE_ID }).success).toBe(
        false
      );
    });
  });
});
