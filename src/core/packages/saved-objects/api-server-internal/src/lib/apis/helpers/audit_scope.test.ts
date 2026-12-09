/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loggerMock } from '@kbn/logging-mocks';
import { RepositoryAuditScope, runInAuditScope } from './audit_scope';

describe('RepositoryAuditScope', () => {
  it('runs held callbacks once, in order, with the denied and omitted objects', () => {
    const scope = new RepositoryAuditScope();
    const calls: string[] = [];
    scope.defer(({ olsDenied, omitted }) =>
      calls.push(`first:${[...olsDenied.keys()]}:${[...omitted]}`)
    );
    scope.defer(() => calls.push('second'));
    scope.recordOlsDecisions(
      new Map([
        ['type:allowed', { status: 'allowed' as const }],
        ['type:hidden', { status: 'not_found' as const }],
        ['type:readonly', { status: 'forbidden' as const, operation: 'edit' }],
      ])
    );
    scope.recordOmitted('type:dropped');

    scope.commit();
    scope.commit();

    expect(calls).toEqual(['first:type:hidden,type:readonly:type:dropped', 'second']);
  });

  it('runs every callback when one fails, then throws the first error', () => {
    const scope = new RepositoryAuditScope();
    const second = jest.fn();
    scope.defer(() => {
      throw new Error('audit failed');
    });
    scope.defer(second);

    expect(() => scope.commit()).toThrow('audit failed');
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('refuses callbacks after the commit', () => {
    const scope = new RepositoryAuditScope();
    scope.commit();

    expect(() => scope.defer(jest.fn())).toThrow('already been committed');
  });
});

describe('runInAuditScope', () => {
  it('commits after the call succeeds and returns its result', async () => {
    const commit = jest.fn();

    const result = await runInAuditScope(loggerMock.create(), async (scope) => {
      scope.defer(commit);
      expect(commit).not.toHaveBeenCalled();
      return 'result';
    });

    expect(result).toBe('result');
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('commits when the call throws, and rethrows the call error', async () => {
    const commit = jest.fn();

    await expect(
      runInAuditScope(loggerMock.create(), async (scope) => {
        scope.defer(commit);
        throw new Error('not found');
      })
    ).rejects.toThrow('not found');
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('fails a call that succeeded when the audit fails', async () => {
    await expect(
      runInAuditScope(loggerMock.create(), async (scope) => {
        scope.defer(() => {
          throw new Error('audit failed');
        });
        return 'result';
      })
    ).rejects.toThrow('audit failed');
  });

  it('keeps the call error and logs the audit failure when both fail', async () => {
    const logger = loggerMock.create();

    await expect(
      runInAuditScope(logger, async (scope) => {
        scope.defer(() => {
          throw new Error('audit failed');
        });
        throw new Error('not found');
      })
    ).rejects.toThrow('not found');
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to write saved objects audit events: audit failed'
    );
  });
});
