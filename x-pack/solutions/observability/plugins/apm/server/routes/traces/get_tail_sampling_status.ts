/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TailSamplingStatusResponse } from '@kbn/apm-api-shared';
import { APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY } from '../../../common/apm_feature_flags';
import { TAIL_SAMPLING_ENABLED_VAR_NAME } from '../../../common/fleet';
import type { APMRouteHandlerResources } from '../apm_routes/register_apm_server_routes';
import { getInternalSavedObjectsClient } from '../../lib/helpers/get_internal_saved_objects_client';
import { APM_PACKAGE_POLICIES_KUERY } from '../fleet/get_apm_package_policies';
import { getTailSamplingStore } from '../settings/tail_sampling/tail_sampling_store';

type Resources = Pick<APMRouteHandlerResources, 'core' | 'plugins' | 'context'>;

async function hasFleetTailSampling({ core, plugins }: Resources): Promise<boolean> {
  const fleetPluginStart = await plugins.fleet?.start();
  if (!fleetPluginStart) {
    return false;
  }
  const savedObjectsClient = await getInternalSavedObjectsClient(await core.start());
  // Page by page, as the policies of a large deployment do not fit the default page of 20,
  // and stop at the first one with tail-based sampling on.
  const pages = await fleetPluginStart.packagePolicyService.fetchAllItems(savedObjectsClient, {
    kuery: APM_PACKAGE_POLICIES_KUERY,
    spaceIds: ['*'],
  });
  for await (const policies of pages) {
    // A disabled integration is not run by Fleet, whatever its inputs say.
    const isOn = policies.some(
      ({ enabled: isPolicyEnabled, inputs }) =>
        isPolicyEnabled &&
        inputs.some(
          ({ enabled, vars }) => enabled && vars?.[TAIL_SAMPLING_ENABLED_VAR_NAME]?.value === true
        )
    );
    if (isOn) {
      return true;
    }
  }
  return false;
}

async function hasManagedTailSampling(resources: Resources): Promise<boolean> {
  const { featureFlags } = await resources.context.core;
  if (!featureFlags.getBooleanValue(APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY, false)) {
    return false;
  }
  const stored = await (await getTailSamplingStore(resources)).get();
  if (!stored) {
    return false;
  }
  // Disabling saves it as off but 'pending', and 'synced' only once the collector has dropped
  // the policy: a failed or unfinished disable leaves it sampling.
  return stored.enabled || stored.policyState !== 'synced';
}

/**
 * Whether the trace documents are only the traces a tail sampling policy kept: by the
 * Fleet APM integration, or by the managed tail sampling. An APM Server run by hand and a
 * collector's sampling are not configured in Kibana, so they are not seen.
 */
export async function getTailSamplingStatus(
  resources: Resources
): Promise<TailSamplingStatusResponse> {
  const [fleet, managed] = await Promise.all([
    hasFleetTailSampling(resources),
    hasManagedTailSampling(resources),
  ]);
  return { tailSamplingEnabled: fleet || managed };
}
