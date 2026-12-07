/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { currentVersion, getKibanaMigratorTestKit } from '@kbn/migrator-test-kit';
import { getBaseMigratorParams, getSampleAType } from '../fixtures/zdt_base.fixtures';
import type { EsRunner, EsServer } from '../test_types';

const BASELINE_VERSION = '8.18.0';
const TYPE = 'sample_a';
const ID = 'conditional-delete';
const ATTRIBUTES = { keyword: 'unchanged', boolean: true };

const getAliasTargets = async (
  client: Awaited<ReturnType<typeof getKibanaMigratorTestKit>>['client'],
  alias: string
): Promise<string[]> => {
  const indices = await client.indices.get({ index: '.kibana*', expand_wildcards: 'all' });
  return Object.entries(indices)
    .filter(([, index]) => index.aliases?.[alias] !== undefined)
    .map(([index]) => index)
    .sort();
};

const captureError = async (operation: () => Promise<unknown>): Promise<Error> => {
  try {
    await operation();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw new Error(`Expected an Error, received [${String(error)}].`);
  }
  throw new Error('Expected the operation to fail.');
};

export const createConditionalDeleteMigrationTest = ({
  startES,
  migrationAlgorithm,
  oldVersionAliasSurvives,
}: {
  startES: EsRunner;
  migrationAlgorithm: 'v2' | 'zdt';
  oldVersionAliasSurvives: boolean;
}) => {
  let esServer: EsServer;

  beforeAll(async () => {
    esServer = await startES();
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  it('keeps an identical replacement when deleting with a pre-migration version', async () => {
    const baseline = await getKibanaMigratorTestKit({
      ...getBaseMigratorParams({ migrationAlgorithm, kibanaVersion: BASELINE_VERSION }),
      types: [getSampleAType()],
    });
    await baseline.runMigrations();
    await baseline.savedObjectsRepository.create(TYPE, ATTRIBUTES, { id: ID });

    const original = await baseline.savedObjectsRepository.get<typeof ATTRIBUTES>(TYPE, ID);
    if (!original.version) {
      throw new Error('The baseline read did not return a Saved Objects version.');
    }
    const staleVersion = original.version;
    const oldVersionAlias = `.kibana_${BASELINE_VERSION}`;
    const newVersionAlias = `.kibana_${currentVersion}`;
    const baselineTargets = await getAliasTargets(baseline.client, oldVersionAlias);
    expect(baselineTargets).toHaveLength(1);

    const upgraded = await getKibanaMigratorTestKit({
      ...getBaseMigratorParams({ migrationAlgorithm, kibanaVersion: currentVersion }),
      types: [getSampleAType()],
    });
    await upgraded.runMigrations();

    const oldTargetsAfterMigration = await getAliasTargets(upgraded.client, oldVersionAlias);
    const newTargetsAfterMigration = await getAliasTargets(upgraded.client, newVersionAlias);
    expect(newTargetsAfterMigration).toEqual(baselineTargets);
    expect(await getAliasTargets(upgraded.client, '.kibana')).toEqual(baselineTargets);
    expect(oldTargetsAfterMigration).toEqual(oldVersionAliasSurvives ? baselineTargets : []);

    const beforeRewrite = await upgraded.savedObjectsRepository.get<typeof ATTRIBUTES>(TYPE, ID);
    expect(beforeRewrite.attributes).toEqual(ATTRIBUTES);
    expect(beforeRewrite.version).toBe(staleVersion);
    const replacement = await upgraded.savedObjectsRepository.update(
      TYPE,
      ID,
      beforeRewrite.attributes
    );
    expect(replacement.attributes).toEqual(ATTRIBUTES);
    expect(replacement.version).not.toBe(staleVersion);

    const oldAliasDeleteError = await captureError(() =>
      baseline.savedObjectsRepository.delete(TYPE, ID, { version: staleVersion })
    );
    if (oldVersionAliasSurvives) {
      expect(SavedObjectsErrorHelpers.isConflictError(oldAliasDeleteError)).toBe(true);
      expect(SavedObjectsErrorHelpers.isNotFoundError(oldAliasDeleteError)).toBe(false);
    } else {
      expect(SavedObjectsErrorHelpers.isNotFoundError(oldAliasDeleteError)).toBe(true);
      expect(SavedObjectsErrorHelpers.isConflictError(oldAliasDeleteError)).toBe(false);
    }

    const addressableAliasDeleteError = await captureError(() =>
      upgraded.savedObjectsRepository.delete(TYPE, ID, { version: staleVersion })
    );
    expect(SavedObjectsErrorHelpers.isConflictError(addressableAliasDeleteError)).toBe(true);
    expect(SavedObjectsErrorHelpers.isNotFoundError(addressableAliasDeleteError)).toBe(false);

    await expect(upgraded.savedObjectsRepository.get(TYPE, ID)).resolves.toEqual(
      expect.objectContaining({ attributes: ATTRIBUTES, version: replacement.version })
    );
  });
};
