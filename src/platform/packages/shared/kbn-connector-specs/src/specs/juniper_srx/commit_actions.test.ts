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
  mockCtx,
  runAction,
  sentBodies,
  xmlReply,
  xnmError,
  xnmWarning,
} from './test_helpers';

/** A successful commit on a shared device carries a warning from somebody else's policy ordering. */
const COMMIT_SUCCESS = xmlReply(
  `<commit-results>${xnmWarning('Policy default-permit is placed below policies that use dynamic-applications')}<routing-engine><name>re0</name><commit-success/><commit-revision-information><new-db-revision>re0-1797414811-137</new-db-revision></commit-revision-information></routing-engine></commit-results>`
);

describe('commitConfig', () => {
  it('sends one commit and reads the routing engine result, keeping warnings', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(COMMIT_SUCCESS) });
    await expect(runAction('commitConfig', ctx)).resolves.toEqual({
      committed: true,
      checkPassed: false,
      revision: 're0-1797414811-137',
      warnings: ['Policy default-permit is placed below policies that use dynamic-applications'],
    });
    expect(sentBodies(ctx)).toEqual(['<commit-configuration/>']);
  });

  it('sends check, confirmed with its timeout and the log comment', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            '<commit-results><routing-engine><commit-check-success/></routing-engine></commit-results>'
          )
        ),
    });
    await expect(
      runAction('commitConfig', ctx, { check: true, comment: 'SOAR <case 7>' })
    ).resolves.toMatchObject({ committed: false, checkPassed: true });
    await runAction('commitConfig', ctx, { confirmed: true, confirmTimeoutMinutes: 5 });
    expect(sentBodies(ctx)).toEqual([
      '<commit-configuration><check/><log>SOAR &lt;case 7&gt;</log></commit-configuration>',
      '<commit-configuration><confirmed/><confirm-timeout>5</confirm-timeout></commit-configuration>',
    ]);
  });

  it('fails with every device error when the commit is refused', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            `<commit-results>${xnmError('application or application-set must be defined')}${xnmError('configuration check-out failed')}</commit-results>`
          )
        ),
    });
    await expect(runAction('commitConfig', ctx)).rejects.toThrow(
      'application or application-set must be defined; configuration check-out failed'
    );
  });

  it('bounds the comment and the confirm timeout', () => {
    expectInputs('commitConfig', [
      [{ comment: 'a'.repeat(512) }, true],
      [{ comment: 'a'.repeat(513) }, false],
      [{ confirmed: true, confirmTimeoutMinutes: 65535 }, true],
      [{ confirmed: true, confirmTimeoutMinutes: 0 }, false],
      [{ allowForeignChanges: true }, false],
    ]);
  });
});

describe('rollbackConfig', () => {
  it('sends one rollback and never commits', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply('<rollback-config-results><load-success/></rollback-config-results>')
        ),
    });
    await expect(runAction('rollbackConfig', ctx, { rollbackIndex: 3 })).resolves.toEqual({
      rollbackIndex: 3,
      warnings: [],
    });
    expect(sentBodies(ctx)).toEqual(['<rollback-config><index>3</index></rollback-config>']);
  });

  it('accepts index 0 to 49', () => {
    expectInputs('rollbackConfig', [
      [{}, true],
      [{ rollbackIndex: 49 }, true],
      [{ rollbackIndex: 50 }, false],
      [{ rollbackIndex: -1 }, false],
    ]);
  });
});
