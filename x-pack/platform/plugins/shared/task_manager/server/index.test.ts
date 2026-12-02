/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { config } from '.';
import type { DeprecatedConfigDetails } from '@kbn/config';
import { applyDeprecations, configDeprecationFactory } from '@kbn/config';
import { configDeprecationsMock } from '@kbn/core/server/mocks';

const CONFIG_PATH = 'xpack.task_manager';

const deprecationContext = configDeprecationsMock.createContext();

const applyTaskManagerDeprecations = (settings: Record<string, unknown> = {}) => {
  const deprecations = config.deprecations!(configDeprecationFactory);
  const deprecationDetails: DeprecatedConfigDetails[] = [];
  const _config = {
    xpack: { task_manager: settings },
  };
  const { config: migrated } = applyDeprecations(
    _config,
    deprecations.map((deprecation) => ({
      deprecation,
      path: CONFIG_PATH,
      context: deprecationContext,
    })),
    () => (details) => deprecationDetails.push(details)
  );
  return {
    deprecations: deprecationDetails,
    messages: deprecationDetails.map(({ message }) => message),
    migrated,
  };
};

describe('deprecations', () => {
  it('logs a warning if max_workers is over limit', () => {
    const { messages } = applyTaskManagerDeprecations({ max_workers: 1000 });
    expect(messages).toMatchInlineSnapshot(`
      Array [
        "Configuring \\"xpack.task_manager.max_workers\\" is deprecated and will be removed in a future version. Remove this setting and use \\"xpack.task_manager.capacity\\" instead.",
        "setting \\"xpack.task_manager.max_workers\\" (1000) greater than 100 is deprecated.",
      ]
    `);
  });

  it.each([true, false])(
    'reports a critical deprecation if unsafe.authenticate_background_task_utilization is set to %s',
    (value) => {
      const { deprecations, migrated } = applyTaskManagerDeprecations({
        unsafe: { authenticate_background_task_utilization: value },
      });
      expect(deprecations).toMatchInlineSnapshot(`
        Array [
          Object {
            "configPath": "xpack.task_manager.unsafe.authenticate_background_task_utilization",
            "correctiveActions": Object {
              "manualSteps": Array [
                "Remove \\"xpack.task_manager.unsafe.authenticate_background_task_utilization\\" from the Kibana config file, CLI flag, or environment variable (in Docker only) before upgrading to 10.0.0.",
              ],
            },
            "level": "critical",
            "message": "Configuring \\"xpack.task_manager.unsafe.authenticate_background_task_utilization\\" is deprecated and will be removed in 10.0.0. Remove this setting; the background task utilization API will always require authentication.",
            "title": "Setting \\"xpack.task_manager.unsafe.authenticate_background_task_utilization\\" is deprecated",
          },
        ]
      `);
      expect(migrated.xpack.task_manager.unsafe.authenticate_background_task_utilization).toBe(
        value
      );
    }
  );

  it('does not report a deprecation if unsafe.authenticate_background_task_utilization is not set', () => {
    const { deprecations } = applyTaskManagerDeprecations({
      unsafe: { exclude_task_types: ['foo'] },
    });
    expect(deprecations).toEqual([]);
  });
});
