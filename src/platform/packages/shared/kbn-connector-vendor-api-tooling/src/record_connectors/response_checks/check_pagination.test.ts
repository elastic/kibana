/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ResponseHandlingFinding } from './response_findings';
import { check, kindsOf } from './__fixtures__/response_check_fixtures';

describe('checkResponseHandling, pagination', () => {
  let findings: ResponseHandlingFinding[];

  beforeAll(async () => {
    findings = await check({ modes: ['pagination'] });
  });

  it('finds a handler that pages for ever', () => {
    expect(kindsOf(findings, 'listLooping')).toEqual(['pagination-unbounded']);
    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'pagination-unbounded',
        action: 'listLooping',
        operation: 'v1 GET /items',
        collectionSize: 0,
      })
    );
  });

  it('finds a handler that drops the last page', () => {
    expect(kindsOf(findings, 'listDropsLast')).toEqual(['pagination-dropped-items']);
    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'pagination-dropped-items',
        action: 'listDropsLast',
        collectionSize: 11,
        missing: 1,
      })
    );
  });

  it('pages a body that is the collection, so such a handler is correct', () => {
    expect(kindsOf(findings, 'listTags')).toEqual([]);
  });

  it('finds a dropped first item whose id is a part of the ids of others', () => {
    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'pagination-dropped-items',
        action: 'listDropsFirst',
        collectionSize: 11,
        missing: 1,
      })
    );
  });

  it('builds collections as large as the pages the handler asks for', () => {
    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'pagination-dropped-items',
        action: 'listDropsLastBig',
        collectionSize: 1001,
        missing: 1,
      })
    );
  });

  it('builds a collection of one page and a bit where pages are too large for more', () => {
    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'pagination-dropped-items',
        action: 'listDropsLastHuge',
        collectionSize: 2001,
        missing: 1,
      })
    );
  });
});
