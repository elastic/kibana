/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { KibanaRequest } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';
import { lazySchema, z } from '@kbn/zod';
import { MANAGE_MONITOR_POLICY_API } from '../../feature';
import { MonitorTypeEnum, type MonitorPolicy } from '../../../common/runtime_types';
import { SYNTHETICS_API_URLS } from '../../../common/constants';
import {
  ALLOWED_SCHEDULES_IN_MINUTES,
  ALLOWED_SCHEDULES_IN_SECONDS,
  getScheduleOptionSeconds,
} from '../../../common/constants/monitor_defaults';
import {
  buildMultiSpaceSettingsRepository,
  getMonitorPolicy,
  getStoredMonitorPolicy,
} from '../../services/monitor_policy';
import type { SyntheticsServerSetup } from '../../types';
import type { RouteContext, SyntheticsRestApiRouteFactory } from '../types';

const MAX_SHARED_SPACES = 500;
// `0` removes the minimum, other values have to be a supported schedule.
const minimumIntervalSchema = lazySchema(() =>
  z.literal([
    0,
    ...[...ALLOWED_SCHEDULES_IN_SECONDS, ...ALLOWED_SCHEDULES_IN_MINUTES].map(
      getScheduleOptionSeconds
    ),
  ])
);

export const MonitorPolicySchema = lazySchema(() =>
  z.strictObject({
    allowedMonitorTypes: z.array(z.enum(MonitorTypeEnum)).max(10).optional(),
    // Every type is required, so that the saved object update overwrites each stored minimum.
    minimumCheckIntervals: z
      .strictObject({
        [MonitorTypeEnum.ICMP]: minimumIntervalSchema,
        [MonitorTypeEnum.TCP]: minimumIntervalSchema,
        [MonitorTypeEnum.HTTP]: minimumIntervalSchema,
        [MonitorTypeEnum.BROWSER]: minimumIntervalSchema,
      })
      .optional(),
    // Spaces the policy should apply to. `*` means all spaces. Omitted keeps the current set.
    spaces: z.array(z.string().min(1).max(256)).min(1).max(MAX_SHARED_SPACES).optional(),
  })
);

/**
 * A change applies to every space that shares the policy, before or after it, so the user needs the
 * privilege in all of them and not only in the current space.
 */
const canManagePolicyInSpaces = async (
  server: SyntheticsServerSetup,
  request: KibanaRequest,
  spaces: string[]
): Promise<boolean> => {
  const { authz } = server.security;
  if (!authz.mode.useRbacForRequest(request) || spaces.length === 0) {
    return true;
  }
  const checkPrivileges = authz.checkPrivilegesWithRequest(request);
  const privileges = { kibana: [authz.actions.api.get(MANAGE_MONITOR_POLICY_API)] };
  const { hasAllRequested } = spaces.includes(ALL_SPACES_ID)
    ? await checkPrivileges.globally(privileges)
    : await checkPrivileges.atSpaces(spaces, privileges);
  return hasAllRequested;
};

/** The error response when the request may not change the policy or the spaces that share it. */
export const getPolicySharingError = async (
  { server, request, response, spaceId }: RouteContext,
  storedSpaces: string[],
  requestedSpaces: string[] = []
) => {
  // There is a single settings object, so saving from a space that does not share it would move the
  // policy and silently remove it from the spaces that do.
  const belongsToOtherSpaces =
    storedSpaces.length > 0 &&
    !storedSpaces.includes(spaceId) &&
    !storedSpaces.includes(ALL_SPACES_ID);
  if (belongsToOtherSpaces) {
    return response.conflict({
      body: {
        message: i18n.translate('xpack.synthetics.server.monitorPolicy.otherSpaces', {
          defaultMessage:
            'These settings belong to other spaces. To apply them here, edit them from one of those spaces and add this space.',
        }),
      },
    });
  }

  const affectedSpaces = [...new Set([...storedSpaces, ...requestedSpaces])];
  if (!(await canManagePolicyInSpaces(server, request, affectedSpaces))) {
    return response.forbidden({
      body: {
        message: i18n.translate('xpack.synthetics.server.monitorPolicy.missingSpacePrivileges', {
          defaultMessage:
            'You need the "Manage monitor policy" privilege in every space that shares the policy.',
        }),
      },
    });
  }
};

// Read-only view of the current policy + the spaces it applies to. Available to any
// Synthetics reader so the settings UI and the monitor forms can render current state.
export const getMonitorPolicyRoute: SyntheticsRestApiRouteFactory<MonitorPolicy> = () => ({
  method: 'GET',
  path: SYNTHETICS_API_URLS.MONITOR_POLICY,
  validate: false,
  handler: async ({ server, request }) => getMonitorPolicy(server, request),
});

// Editing the policy is gated behind the dedicated `manage-monitor-policy` privilege so monitor
// writers (base `all`) cannot widen the policy that constrains them. The policy is stored on the
// shared multi-space settings object and can be applied across multiple spaces, like the remote
// clusters settings.
export const editMonitorPolicyRoute: SyntheticsRestApiRouteFactory<MonitorPolicy> = () => ({
  method: 'PUT',
  path: SYNTHETICS_API_URLS.MONITOR_POLICY,
  writeAccess: false,
  requiredPrivileges: [MANAGE_MONITOR_POLICY_API],
  validate: {
    body: MonitorPolicySchema,
  },
  handler: async (routeContext) => {
    const { server, request } = routeContext;
    const { spaces, ...policy } = request.body as z.infer<typeof MonitorPolicySchema>;
    const { spaces: storedSpaces } = await getStoredMonitorPolicy(server);
    const sharingError = await getPolicySharingError(routeContext, storedSpaces, spaces);
    if (sharingError) {
      return sharingError;
    }

    const repository = buildMultiSpaceSettingsRepository(server, request);
    // Send only the fields being changed; the repository merges over the stored object,
    // preserving co-located settings (e.g. CCS remote clusters). Reading first would be
    // wrong here — a space-scoped read can miss the globally-shared object and return
    // defaults that would then overwrite the real stored values.
    const saved = await repository.save(policy, spaces);

    return {
      allowedMonitorTypes: saved.allowedMonitorTypes ?? [],
      minimumCheckIntervals: saved.minimumCheckIntervals ?? {},
      spaces: saved.spaces,
    };
  },
});
