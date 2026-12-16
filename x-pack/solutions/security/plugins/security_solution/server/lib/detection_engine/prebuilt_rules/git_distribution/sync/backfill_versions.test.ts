/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { getPrebuiltRuleMock } from '../../model/rule_assets/prebuilt_rule_asset.mock';
import type { ContentChange, ContentSource } from '../content_source';
import type { LibraryDefinition } from '../library_definition';
import { backfillVersions } from './backfill_versions';

const definition: LibraryDefinition = {
  id: 'elastic',
  transport: { type: 'static', url: 'https://feed.test', channel: 'main' },
  trust: { type: 'sshsig', publicKeys: [] },
  write: 'none',
};

function rule(ruleId: string, version: number, current: boolean): ContentChange {
  return {
    type: 'upsert',
    ruleId,
    version,
    current,
    body: { ...getPrebuiltRuleMock({ rule_id: ruleId, version }) },
  };
}

describe('backfillVersions', () => {
  function setup(changes: ContentChange[]) {
    const savedObjectsClient = savedObjectsClientMock.create();
    const source: ContentSource = {
      head: jest.fn().mockResolvedValue({ id: 'head', seq: 7 }),
      diff: jest.fn().mockImplementation(async function* () {
        yield* changes;
      }),
      stats: jest
        .fn()
        .mockReturnValue({
          requests: 3,
          bytes: 2048,
          bySource: { bundles: { requests: 3, bytes: 2048 } },
        }),
    };

    savedObjectsClient.bulkCreate.mockImplementation(async (objects) => ({
      saved_objects: objects.map((object) => ({ ...object, references: [] })) as never,
    }));

    return {
      savedObjectsClient,
      source,
      run: (wanted: Array<{ ruleId: string; version: number }>) =>
        backfillVersions(definition, source, wanted, {
          savedObjectsClient,
          withLock: (_id, callback) => callback(),
          logger: loggingSystemMock.createLogger(),
        }),
    };
  }

  it('reads the library from the start and writes only the requested versions, current or historical', async () => {
    const { run, source, savedObjectsClient } = setup([
      rule('a', 3, true),
      rule('a', 2, false),
      rule('a', 1, false),
      rule('b', 1, true),
      { type: 'revoke', ruleId: 'c', version: 1 },
    ]);

    const result = await run([
      { ruleId: 'a', version: 2 },
      { ruleId: 'a', version: 3 },
    ]);

    expect(source.diff).toHaveBeenCalledWith(undefined, { id: 'head', seq: 7 });
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledTimes(1);
    expect(savedObjectsClient.bulkCreate.mock.calls[0][0].map(({ id }) => id)).toEqual([
      'a_3',
      'a_2',
    ]);
    expect(savedObjectsClient.bulkDelete).not.toHaveBeenCalled();
    expect(result).toMatchObject({ written: 2, unresolved: [] });
  });

  it('reports versions the library does not have', async () => {
    const { run } = setup([rule('a', 1, true)]);

    await expect(
      run([
        { ruleId: 'a', version: 1 },
        { ruleId: 'gone', version: 4 },
      ])
    ).resolves.toMatchObject({
      written: 1,
      revision: { seq: 7 },
      unresolved: [{ ruleId: 'gone', version: 4 }],
    });
  });
});
