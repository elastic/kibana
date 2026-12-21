/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  COMMIT_CHECK_SUCCESS,
  COMMIT_SUCCESS,
  expectInputs,
  httpError,
  mockCtx,
  ROLLBACK_SUCCESS,
  runAction,
  sentBodies,
  xmlReply,
} from './test_helpers';

const DIFF_BODY = '<get-configuration format="text" compare="rollback" rollback="0"/>';

const DIFF_REPLY = xmlReply(
  '<configuration-information><configuration-output>[edit security address-book global]\n' +
    '+   address 192_0_2_250_32 192.0.2.250/32;</configuration-output></configuration-information>'
);

/** The difference a wipe of the shared candidate produced on the lab device: deletions only. */
const WIPE_DIFF = xmlReply(
  '<configuration-information><configuration-output>[edit]\n' +
    '-  system {\n' +
    '-      host-name srx-example;\n' +
    '-      login {\n' +
    '-          user srx-automation;\n' +
    '-      }\n' +
    '-  }</configuration-output></configuration-information>'
);

/** The difference an unblockIp stages: a removal inside the address book the connector edits. */
const OWN_REMOVAL_DIFF = xmlReply(
  '<configuration-information><configuration-output>[edit security]\n' +
    '    address-book global {\n' +
    '        address-set SOAR-CONTAINMENT {\n' +
    '-           address 192_0_2_250_32;\n' +
    '        }\n' +
    '    }</configuration-output></configuration-information>'
);

describe('commitConfig input rules', () => {
  it('bounds the note and the confirmation deadline', () => {
    expectInputs('commitConfig', [
      [{}, true],
      [{ comment: 'a'.repeat(512) }, true],
      [{ comment: 'a'.repeat(513) }, false],
      [{ confirmTimeoutMinutes: 1 }, true],
      [{ confirmTimeoutMinutes: 65535 }, true],
      [{ confirmTimeoutMinutes: 65536 }, false],
      [{ confirmTimeoutMinutes: 0 }, false],
      [{ confirmTimeoutMinutes: 1.5 }, false],
      [{ check: true, confirmed: false }, true],
      [{ allowForeignChanges: true }, true],
      [{ allowForeignChanges: 'yes' }, false],
      [{ unknown: 1 }, false],
    ]);
  });
});

describe('commitConfig', () => {
  it('captures the difference first, then commits, and reports what the device said', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(xmlReply(COMMIT_SUCCESS));
    const ctx = mockCtx({ request });
    const result = await runAction('commitConfig', ctx, { comment: 'SOAR block' });

    expect(sentBodies(ctx)).toEqual([
      DIFF_BODY,
      '<commit-configuration><log>SOAR block</log></commit-configuration>',
    ]);
    expect(result).toMatchObject({
      committed: true,
      checkOnly: false,
      checkPassed: false,
      confirmed: false,
      confirmTimeoutMinutes: undefined,
      revision: 're0-1797414811-137',
    });
    expect(result.preCommitDiff).toContain('+   address 192_0_2_250_32 192.0.2.250/32;');
  });

  it('reports the warning a shared device always sends without failing the commit', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(xmlReply(COMMIT_SUCCESS));
    const result = await runAction('commitConfig', mockCtx({ request }), {});
    expect(result.warnings).toEqual([
      "Policy 'default-permit' is placed below policies that use dynamic-applications",
    ]);
    expect(result.committed).toBe(true);
  });

  it('refuses to commit a candidate that removes configuration the connector never stages', async () => {
    const request = jest.fn().mockResolvedValueOnce(WIPE_DIFF);
    await expect(runAction('commitConfig', mockCtx({ request }), {})).rejects.toThrow(
      'removes or suspends 6 line(s) outside the address book and the security policies this connector edits, under [edit system]'
    );
    // Only the difference was read: no commit was sent.
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('commits such a candidate when the caller asks for it deliberately', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(WIPE_DIFF)
      .mockResolvedValueOnce(xmlReply(COMMIT_SUCCESS));
    const result = await runAction('commitConfig', mockCtx({ request }), {
      allowForeignChanges: true,
    });
    expect(result).toMatchObject({ committed: true });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('commits a removal the connector itself stages, such as an unblock', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(OWN_REMOVAL_DIFF)
      .mockResolvedValueOnce(xmlReply(COMMIT_SUCCESS));
    const result = await runAction('commitConfig', mockCtx({ request }), {});
    expect(result).toMatchObject({ committed: true });
    expect(result.preCommitDiff).toContain('address 192_0_2_250_32;');
  });

  it('reports a check-only run as checked and not committed', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(xmlReply(COMMIT_CHECK_SUCCESS));
    const ctx = mockCtx({ request });
    const result = await runAction('commitConfig', ctx, { check: true });
    expect(sentBodies(ctx)[1]).toBe('<commit-configuration><check/></commit-configuration>');
    expect(result).toMatchObject({ committed: false, checkOnly: true, checkPassed: true });
  });

  it('sends the deadline only together with a confirmed commit', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(xmlReply(COMMIT_SUCCESS));
    const ctx = mockCtx({ request });
    const result = await runAction('commitConfig', ctx, {
      confirmed: true,
      confirmTimeoutMinutes: 3,
    });
    expect(sentBodies(ctx)[1]).toBe(
      '<commit-configuration><confirmed/><confirm-timeout>3</confirm-timeout></commit-configuration>'
    );
    expect(result).toMatchObject({ confirmed: true, confirmTimeoutMinutes: 3 });
  });

  it('leaves the deadline out when the commit is not confirmed', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(xmlReply(COMMIT_SUCCESS));
    const ctx = mockCtx({ request });
    await runAction('commitConfig', ctx, { confirmTimeoutMinutes: 42 });
    expect(sentBodies(ctx)[1]).toBe('<commit-configuration/>');
  });

  it('escapes a note that would otherwise change the document', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(xmlReply(COMMIT_SUCCESS));
    const ctx = mockCtx({ request });
    await runAction('commitConfig', ctx, { comment: '</log><evil/>' });
    expect(sentBodies(ctx)[1]).toBe(
      '<commit-configuration><log>&lt;/log&gt;&lt;evil/&gt;</log></commit-configuration>'
    );
  });

  it('fails with the device message when the commit is refused with HTTP 200', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(
        xmlReply(
          '<commit-results xmlns:xnm="x"><xnm:error><source-daemon>dcd</source-daemon>' +
            '<message>configuration check-out failed</message></xnm:error></commit-results>'
        )
      );
    await expect(runAction('commitConfig', mockCtx({ request }), {})).rejects.toThrow(
      'Juniper SRX commitConfig was refused by the device: configuration check-out failed (reported by dcd)'
    );
  });
});

describe('a device answer that confirms nothing', () => {
  const NO_CONFIRMATION =
    '<commit-results><routing-engine><name>re0</name></routing-engine></commit-results>';

  it('makes commitConfig throw instead of reporting committed false', async () => {
    // Every staging action fails when the device does not confirm; a commit that returned
    // committed false would let a workflow step pass with nothing live.
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(xmlReply(NO_CONFIRMATION));
    await expect(runAction('commitConfig', mockCtx({ request }), {})).rejects.toThrow(
      'did not confirm the commit'
    );
  });

  it('makes a commitConfig check throw when the device confirms no check', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(DIFF_REPLY)
      .mockResolvedValueOnce(xmlReply(NO_CONFIRMATION));
    await expect(runAction('commitConfig', mockCtx({ request }), { check: true })).rejects.toThrow(
      'did not confirm the check'
    );
  });

  it('makes rollbackConfig at index 0 throw instead of reporting loaded false', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(xmlReply('<rollback-config-results></rollback-config-results>'));
    await expect(
      runAction('rollbackConfig', mockCtx({ request }), { rollbackIndex: 0 })
    ).rejects.toThrow('did not confirm the rollback at index 0');
  });
});

describe('rollbackConfig', () => {
  it('bounds the index to the configurations the device keeps', () => {
    expectInputs('rollbackConfig', [
      [{}, true],
      [{ rollbackIndex: 0 }, true],
      [{ rollbackIndex: 49 }, true],
      [{ rollbackIndex: 50 }, false],
      [{ rollbackIndex: -1 }, false],
      [{ rollbackIndex: 1.5 }, false],
    ]);
  });

  it('discards the candidate at index 0 in one request and does not commit', async () => {
    const request = jest.fn().mockResolvedValueOnce(xmlReply(ROLLBACK_SUCCESS));
    const ctx = mockCtx({ request });
    const result = await runAction('rollbackConfig', ctx, { rollbackIndex: 0 });
    expect(sentBodies(ctx)).toEqual(['<rollback-config><index>0</index></rollback-config>']);
    expect(result).toMatchObject({ rollbackIndex: 0, loaded: true, committed: false });
  });

  it('loads an earlier configuration and commits it as two sequential requests', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(xmlReply(ROLLBACK_SUCCESS))
      .mockResolvedValueOnce(xmlReply(COMMIT_SUCCESS));
    const ctx = mockCtx({ request });
    const result = await runAction('rollbackConfig', ctx, { rollbackIndex: 3 });
    expect(sentBodies(ctx)).toEqual([
      '<rollback-config><index>3</index></rollback-config>',
      '<commit-configuration/>',
    ]);
    expect(result).toMatchObject({
      rollbackIndex: 3,
      loaded: true,
      committed: true,
      revision: 're0-1797414811-137',
    });
  });

  it('does not commit when the device does not confirm the rollback load', async () => {
    // Without this guard an unconfirmed load would commit whatever the shared candidate holds.
    const request = jest
      .fn()
      .mockResolvedValueOnce(xmlReply('<rollback-config-results></rollback-config-results>'));
    const ctx = mockCtx({ request });
    await expect(runAction('rollbackConfig', ctx, { rollbackIndex: 3 })).rejects.toThrow(
      'did not confirm that it loaded configuration 3'
    );
    expect(sentBodies(ctx)).toEqual(['<rollback-config><index>3</index></rollback-config>']);
  });

  it('reports the candidate state as unknown rather than claiming it is untouched', async () => {
    // A missing load-success says the load was not confirmed, not that nothing reached the
    // candidate, so the message must not promise the candidate is unchanged.
    const request = jest
      .fn()
      .mockResolvedValueOnce(xmlReply('<rollback-config-results></rollback-config-results>'));
    const error = await runAction('rollbackConfig', mockCtx({ request }), {
      rollbackIndex: 3,
    }).catch((e: Error) => e);
    expect((error as Error).message).toContain('is unknown');
    expect((error as Error).message).toContain('commitConfig check true');
    expect((error as Error).message).not.toContain('unchanged by this action');
  });

  it('discards the loaded candidate and names both outcomes when the commit is refused', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(xmlReply(ROLLBACK_SUCCESS))
      .mockRejectedValueOnce(httpError(500, 'commit refused'))
      .mockResolvedValueOnce(xmlReply(ROLLBACK_SUCCESS));
    const ctx = mockCtx({ request });
    await expect(runAction('rollbackConfig', ctx, { rollbackIndex: 3 })).rejects.toThrow(
      'configuration 3 was loaded into the candidate but the commit was refused. The connector then discarded that candidate with a rollback at index 0'
    );
    expect(sentBodies(ctx)).toEqual([
      '<rollback-config><index>3</index></rollback-config>',
      '<commit-configuration/>',
      '<rollback-config><index>0</index></rollback-config>',
    ]);
  });

  it('keeps the HTTP response of the refused commit on the error it throws', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(xmlReply(ROLLBACK_SUCCESS))
      .mockRejectedValueOnce(httpError(503, 'commit refused'))
      .mockResolvedValueOnce(xmlReply(ROLLBACK_SUCCESS));
    await expect(
      runAction('rollbackConfig', mockCtx({ request }), {
        rollbackIndex: 3,
      })
    ).rejects.toMatchObject({
      response: { status: 503 },
    });
  });

  it('says so when it could not discard the candidate either', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(xmlReply(ROLLBACK_SUCCESS))
      .mockRejectedValueOnce(httpError(500, 'commit refused'))
      .mockRejectedValueOnce(httpError(500, 'rollback refused'));
    await expect(
      runAction('rollbackConfig', mockCtx({ request }), { rollbackIndex: 3 })
    ).rejects.toThrow('could not discard that candidate, so it is still staged on the device');
  });
});
