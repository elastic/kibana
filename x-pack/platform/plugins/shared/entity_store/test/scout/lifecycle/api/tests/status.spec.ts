/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { apiTest } from '@kbn/scout';
import { PUBLIC_HEADERS, ENTITY_STORE_TAGS } from '../../../common/fixtures/constants';
import {
  getStatus,
  installAllEntityTypes,
  stopAllEntityTypes,
  stopEntityTypes,
  uninstallAllEntityTypes,
  waitForDualProcessFlag,
} from '../../../common/fixtures/helpers';
import { FF_ENABLE_ENTITY_STORE_V2, FF_DUAL_PROCESS_ENABLED } from '../../../../../common';
import {
  LOG_EXTRACTION_MAX_LOGS_PER_WINDOW_DEFAULT,
  LOG_EXTRACTION_CAP_BEHAVIOR_DEFAULT,
} from '../../../../../server/domain/saved_objects';

const ALL_ENTITY_TYPES = ['generic', 'host', 'service', 'user'];

apiTest.describe('Entity Store Status API tests', { tag: ENTITY_STORE_TAGS }, () => {
  let defaultHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth, kbnClient, apiClient, apiServices }) => {
    const credentials = await samlAuth.asInteractiveUser('admin');
    defaultHeaders = {
      ...credentials.cookieHeader,
      ...PUBLIC_HEADERS,
    };
    await kbnClient.uiSettings.update({
      [FF_ENABLE_ENTITY_STORE_V2]: true,
    });
    // This suite asserts the generic single-process engine defaults (e.g.
    // maxLogsPerWindowCapBehavior), not priority/non-priority specific behavior.
    await apiServices.core.settings({
      'feature_flags.overrides': { [FF_DUAL_PROCESS_ENABLED]: false },
    });


    // waitForDualProcessFlag check requires entity store to be installed.
    const install = await installAllEntityTypes(apiClient, defaultHeaders);
    expect([200, 201]).toContain(install.statusCode);
    await waitForDualProcessFlag(apiClient, defaultHeaders, false);
  });

  apiTest.afterEach(async ({ apiClient }) => {
    await uninstallAllEntityTypes(apiClient, defaultHeaders);
  });

  apiTest.afterAll(async ({ apiServices }) => {
    // Only `null` removes the override, see per_process_config.spec.ts.
    await apiServices.core.settings({
      'feature_flags.overrides': { [FF_DUAL_PROCESS_ENABLED]: null },
    });
  });

  apiTest(
    'Should return status "running" with all 4 engine types "started" after a full install',
    async ({ apiClient }) => {
      await installAllEntityTypes(apiClient, defaultHeaders);

      const status = await getStatus(apiClient, defaultHeaders);
      expect(status.statusCode).toBe(200);
      expect(status.body.status).toBe('running');

      const engineTypes = status.body.engines.map((e) => e.type).sort();
      expect(engineTypes).toStrictEqual(ALL_ENTITY_TYPES);

      for (const engine of status.body.engines) {
        expect(engine.status).toBe('started');
        expect(engine.maxLogsPerWindow).toBe(LOG_EXTRACTION_MAX_LOGS_PER_WINDOW_DEFAULT);
        expect(engine.maxLogsPerWindowCapBehavior).toBe(LOG_EXTRACTION_CAP_BEHAVIOR_DEFAULT);
      }
    }
  );

  apiTest(
    'Should return status "not_installed" and an empty engines array when the store is uninstalled',
    async ({ apiClient }) => {
      await uninstallAllEntityTypes(apiClient, defaultHeaders);

      const status = await getStatus(apiClient, defaultHeaders);
      expect(status.statusCode).toBe(200);
      expect(status.body.status).toBe('not_installed');
      expect(status.body.engines).toStrictEqual([]);
    }
  );

  apiTest(
    'Should return overall status "running" when 3 engines are "started" and 1 is "stopped"',
    async ({ apiClient }) => {
      await installAllEntityTypes(apiClient, defaultHeaders);
      await stopEntityTypes(apiClient, defaultHeaders, ['user']);

      const status = await getStatus(apiClient, defaultHeaders);
      expect(status.body.status).toBe('running');

      const userEngine = status.body.engines.find((e) => e.type === 'user');
      expect(userEngine!.status).toBe('stopped');

      const otherEngines = status.body.engines.filter((e) => e.type !== 'user');
      for (const engine of otherEngines) {
        expect(engine.status).toBe('started');
      }
    }
  );

  apiTest(
    'Should return overall status "stopped" when all 4 engines are stopped',
    async ({ apiClient }) => {
      await installAllEntityTypes(apiClient, defaultHeaders);
      await stopAllEntityTypes(apiClient, defaultHeaders);

      const status = await getStatus(apiClient, defaultHeaders);
      expect(status.body.status).toBe('stopped');

      for (const engine of status.body.engines) {
        expect(engine.status).toBe('stopped');
      }
    }
  );
});
