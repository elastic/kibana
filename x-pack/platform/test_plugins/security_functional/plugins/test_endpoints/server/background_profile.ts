/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginSetupContract as ActionsPluginSetup } from '@kbn/actions-plugin/server';
import type { AlertingServerSetup } from '@kbn/alerting-plugin/server';
import { schema } from '@kbn/config-schema';
import type { CoreSetup, KibanaRequest } from '@kbn/core/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import { TaskCost, type TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import { z } from '@kbn/zod/v4';

import type { PluginStartDependencies } from '.';

/** Records, at run time, the profile ID that background work resolves for its credential. */
export const PROFILE_TASK_TYPE = 'securityTestEndpoints:profile';
export const PROFILE_RULE_TYPE = 'test.securityTestEndpoints.profile';
export const PROFILE_CONNECTOR_TYPE = 'test.security-profile-recorder';
export const PROFILE_FEATURE_ID = 'securityTestEndpointsProfile';

const alertingFeatures = [{ ruleTypeId: PROFILE_RULE_TYPE, consumers: [PROFILE_FEATURE_ID] }];

interface ConnectorParams extends Record<string, unknown> {
  key: string;
}
type Empty = Record<string, never>;

interface InitBackgroundProfileParams {
  core: CoreSetup<PluginStartDependencies>;
  taskManager: TaskManagerSetupContract;
  actions?: ActionsPluginSetup;
  alerting?: AlertingServerSetup;
  features?: FeaturesPluginSetup;
}

export const initBackgroundProfile = ({
  core,
  taskManager,
  actions,
  alerting,
  features,
}: InitBackgroundProfileParams): void => {
  const getProfileId = async (request: KibanaRequest | undefined): Promise<string | null> => {
    if (!request) {
      return null;
    }
    const [coreStart] = await core.getStartServices();
    return (await coreStart.userProfile.getCurrentProfileId({ request })) ?? null;
  };

  taskManager.registerTaskDefinitions({
    [PROFILE_TASK_TYPE]: {
      title: 'Profile ID recorder',
      description: 'Records the profile ID resolved for the task credential.',
      timeout: '30s',
      cost: TaskCost.Tiny,
      maxAttempts: 1,
      createTaskRunner: ({ taskInstance, fakeRequest }) => ({
        run: async () => {
          const profileId = await getProfileId(fakeRequest);
          const { scheduleChild } = taskInstance.params;
          if (scheduleChild !== true || !fakeRequest) {
            return { state: { profileId } };
          }

          // A task scheduled from a task gets the fake request of its parent, as at run time.
          const [, { taskManager: taskManagerStart }] = await core.getStartServices();
          const child = await taskManagerStart.schedule(
            {
              taskType: PROFILE_TASK_TYPE,
              params: {},
              state: {},
              schedule: { interval: '1h' },
            },
            { request: fakeRequest }
          );
          return { state: { profileId, childTaskId: child.id } };
        },
      }),
    },
  });

  const router = core.http.createRouter();
  router.post(
    {
      path: '/internal/test_endpoints/profile/tasks',
      options: { access: 'internal' },
      security: {
        authz: { enabled: false, reason: 'Test endpoint scheduling a profile recorder task' },
      },
      validate: {
        body: schema.object({
          cloneApiKey: schema.boolean({ defaultValue: false }),
          scheduleChild: schema.boolean({ defaultValue: false }),
        }),
      },
    },
    async (_context, request, response) => {
      const [, { taskManager: taskManagerStart }] = await core.getStartServices();
      const { cloneApiKey, scheduleChild } = request.body;
      // Recurring, so the task and its state are kept after the first run.
      const task = await taskManagerStart.schedule(
        {
          taskType: PROFILE_TASK_TYPE,
          params: { scheduleChild },
          state: {},
          schedule: { interval: '1h' },
        },
        { request, ...(cloneApiKey ? { cloneApiKey: true } : {}) }
      );
      return response.ok({ body: { id: task.id } });
    }
  );

  if (!actions || !alerting || !features) {
    return;
  }

  features.registerKibanaFeature({
    id: PROFILE_FEATURE_ID,
    name: 'Profile recorder',
    app: ['kibana'],
    category: { id: 'foo', label: 'foo' },
    alerting: alertingFeatures,
    privileges: {
      all: {
        app: ['kibana'],
        savedObject: { all: [], read: [] },
        alerting: { rule: { all: alertingFeatures } },
        ui: [],
      },
      read: {
        app: ['kibana'],
        savedObject: { all: [], read: [] },
        alerting: { rule: { read: alertingFeatures } },
        ui: [],
      },
    },
  });

  alerting.registerType({
    id: PROFILE_RULE_TYPE,
    name: 'Test: always fires',
    actionGroups: [{ id: 'default', name: 'Default' }],
    category: 'kibana',
    producer: PROFILE_FEATURE_ID,
    solution: 'stack',
    defaultActionGroupId: 'default',
    minimumLicenseRequired: 'basic',
    isExportable: false,
    async executor({ services }) {
      services.alertFactory.create('profile').scheduleActions('default');
      return { state: {} };
    },
    validate: { params: { validate: (params) => params } },
  });

  const recordedActionProfiles = new Map<string, string | null>();
  const emptySchema = z.object({}).strict().default({});

  actions.registerType<Empty, Empty, ConnectorParams>({
    id: PROFILE_CONNECTOR_TYPE,
    name: 'Test: profile recorder',
    minimumLicenseRequired: 'gold',
    supportedFeatureIds: ['alerting'],
    validate: {
      config: { schema: emptySchema },
      secrets: { schema: emptySchema },
      params: { schema: z.object({ key: z.string().max(128) }).strict() },
    },
    // Only system connectors receive the request; others get the profile ID Actions resolves.
    async executor({ actionId, params, profileUid }) {
      recordedActionProfiles.set(params.key, profileUid ?? null);
      return { status: 'ok', actionId };
    },
  });

  router.get(
    {
      path: '/internal/test_endpoints/profile/actions/{key}',
      options: { access: 'internal' },
      security: {
        authz: { enabled: false, reason: 'Test endpoint reading a recorded action profile' },
      },
      validate: { params: schema.object({ key: schema.string({ maxLength: 128 }) }) },
    },
    async (_context, request, response) => {
      const { key } = request.params;
      return response.ok({
        body: {
          recorded: recordedActionProfiles.has(key),
          profileId: recordedActionProfiles.get(key) ?? null,
        },
      });
    }
  );
};
