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

describe('checkResponseHandling, errors', () => {
  let findings: ResponseHandlingFinding[];

  beforeAll(async () => {
    findings = await check({ modes: ['errors'] });
  });

  it('finds a handler that crashes on a failure status', () => {
    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'error-crash',
        action: 'getItemCrashing',
        operation: 'v1 GET /items/{id}',
        status: 400,
      })
    );
    expect(kindsOf(findings, 'getItemCrashing')).toEqual(['error-crash']);
  });

  it('serves 400, 401, 429 and 500 whether the spec declares them or not', () => {
    // GET /items declares no error status.
    expect(
      findings
        .filter(({ action: name, kind }) => name === 'listSwallowing' && kind === 'error-swallowed')
        .map((finding) => ('status' in finding ? finding.status : undefined))
    ).toEqual([400, 401, 429, 500]);
  });

  it('finds a handler that returns a result for a failure status', () => {
    expect(findings).toContainEqual({
      kind: 'error-swallowed',
      action: 'getItemSwallowing',
      operation: 'v1 GET /items/{id}',
      status: 400,
    });
  });

  it('lets a read action answer a 404 with a result, but not any other failure', () => {
    expect(kindsOf(findings, 'getItemOrNothing')).toEqual([]);
    expect(
      findings.some(
        (finding) =>
          finding.action === 'getItemSwallowing' && 'status' in finding && finding.status === 404
      )
    ).toBe(false);
  });

  it('still checks a 404 for an action that changes something', () => {
    expect(findings.filter(({ action: name }) => name === 'deleteItemSwallowing')).toEqual([
      {
        kind: 'error-swallowed',
        action: 'deleteItemSwallowing',
        operation: 'v1 DELETE /items/{id}',
        status: 404,
      },
    ]);
  });

  it('finds the operations an action calls with every generated input', () => {
    // The default input calls only one of the two.
    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'error-crash',
        action: 'getEither',
        operation: 'v1 GET /tags',
        status: 400,
      })
    );
    expect(
      findings.some(
        (finding) =>
          finding.action === 'getEither' &&
          'operation' in finding &&
          finding.operation === 'v1 GET /items/{id}'
      )
    ).toBe(false);
  });

  describe('opting out only some operations', () => {
    const reason = 'Deliberately different';
    const scoped = (path: string) => ({
      errors: { reason, operations: [{ source: 'v1', method: 'get', path }] },
    });

    it('skips the operations it names', async () => {
      const result = await check({
        modes: ['errors'],
        fixtures: { getEither: { responseChecks: scoped('/tags') } },
      });
      expect(result.filter(({ action: name }) => name === 'getEither')).toEqual([]);
    });

    it('skips only the statuses it names, for every operation when it names none', async () => {
      const result = await check({
        modes: ['errors'],
        fixtures: {
          deleteItemSwallowing: { responseChecks: { errors: { reason, statuses: [404] } } },
          getItemSwallowing: { responseChecks: { errors: { reason, statuses: [400, 401] } } },
        },
      });
      expect(result.filter(({ action: name }) => name === 'deleteItemSwallowing')).toEqual([]);
      expect(
        result
          .filter(({ action: name }) => name === 'getItemSwallowing')
          .map((finding) => ('status' in finding ? finding.status : undefined))
      ).toEqual([429, 500]);
    });

    it('still checks the action for the operations it does not name', async () => {
      const result = await check({
        modes: ['errors'],
        fixtures: { getEither: { responseChecks: scoped('/items/{id}') } },
      });
      expect(result).toContainEqual(
        expect.objectContaining({ action: 'getEither', operation: 'v1 GET /tags' })
      );
    });

    it('reports the operations and statuses it names that the check does not reach', async () => {
      const result = await check({
        modes: ['errors'],
        fixtures: {
          getEither: {
            responseChecks: {
              errors: {
                reason,
                operations: [
                  { source: 'v1', method: 'get', path: '/items/{id}' },
                  { source: 'v1', method: 'get', path: '/gone' },
                ],
                statuses: [500, 418],
              },
            },
          },
        },
      });
      expect(result.filter(({ kind }) => kind === 'unused-opt-out')).toEqual([
        { kind: 'unused-opt-out', action: 'getEither', check: 'errors', entry: 'v1 GET /gone' },
        { kind: 'unused-opt-out', action: 'getEither', check: 'errors', entry: 'HTTP 418' },
      ]);
    });
  });
});
