/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import {
  MAX_SELECTED_REMOTE_CLUSTERS,
  REMOTE_CLUSTER_NAME_MAX_LENGTH,
  type RemoteClustersSettingsResponse,
  type RemoteClustersStatusResponse,
} from '../../../common/indices';
import {
  getRemoteClusters,
  getRemoteClustersSettings,
  saveRemoteClustersSettings,
} from '../../services/settings/remote_clusters_settings';
import {
  clustersOfSettings,
  getRemoteClustersStatus,
} from '../../services/settings/remote_clusters_status';
import { getRequestAbortedSignal } from '../get_request_aborted_signal';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';

export const SETTINGS_GET_ENDPOINT = 'GET /internal/digital_experience/settings';
export const SETTINGS_CLUSTERS_STATUS_ENDPOINT =
  'GET /internal/digital_experience/settings/clusters';
export const SETTINGS_SAVE_ENDPOINT = 'PUT /internal/digital_experience/settings';

const OPTIONS = { access: 'internal' } as const;

/** Reading the settings needs the app's read privilege; changing them, its manage one. */
const READ_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] },
};
const WRITE_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manage] },
};

const getRoute = createDigitalExperienceServerRoute({
  endpoint: SETTINGS_GET_ENDPOINT,
  options: OPTIONS,
  security: READ_SECURITY,
  handler: async ({
    context,
    logger,
    isCrossProjectSearch,
  }): Promise<RemoteClustersSettingsResponse> => {
    const { savedObjects, elasticsearch } = await context.core;
    const [settings, remoteClusters] = await Promise.all([
      getRemoteClustersSettings(savedObjects.client),
      getRemoteClusters(elasticsearch.client.asInternalUser, logger),
    ]);
    return {
      settings,
      remoteClusters: remoteClusters ?? [],
      isCrossProjectSearch: isCrossProjectSearch(),
    };
  },
});

const saveRoute = createDigitalExperienceServerRoute({
  endpoint: SETTINGS_SAVE_ENDPOINT,
  options: OPTIONS,
  security: WRITE_SECURITY,
  params: lazySchema(() =>
    z.object({
      body: z.object({
        useAllRemoteClusters: z.boolean(),
        selectedRemoteClusters: z
          .array(z.string().min(1).max(REMOTE_CLUSTER_NAME_MAX_LENGTH))
          .max(MAX_SELECTED_REMOTE_CLUSTERS),
      }),
    })
  ),
  handler: async ({
    params,
    context,
    logger,
    isCrossProjectSearch,
  }): Promise<RemoteClustersSettingsResponse> => {
    const { savedObjects, elasticsearch } = await context.core;
    const [settings, remoteClusters] = await Promise.all([
      saveRemoteClustersSettings(savedObjects.client, params.body),
      getRemoteClusters(elasticsearch.client.asInternalUser, logger),
    ]);
    return {
      settings,
      remoteClusters: remoteClusters ?? [],
      isCrossProjectSearch: isCrossProjectSearch(),
    };
  },
});

/** The clusters the views search, each with whether it is up and has session summaries. */
const clustersStatusRoute = createDigitalExperienceServerRoute({
  endpoint: SETTINGS_CLUSTERS_STATUS_ENDPOINT,
  options: OPTIONS,
  security: READ_SECURITY,
  handler: async ({
    context,
    request,
    logger,
    isCrossProjectSearch,
  }): Promise<RemoteClustersStatusResponse> => {
    // Under CPS the projects are searched by routing, and there are no remote clusters to probe.
    if (isCrossProjectSearch()) {
      return { clusters: [] };
    }
    const { savedObjects, elasticsearch } = await context.core;
    const [settings, remoteClusters] = await Promise.all([
      getRemoteClustersSettings(savedObjects.client),
      getRemoteClusters(elasticsearch.client.asInternalUser, logger),
    ]);
    return {
      clusters: await getRemoteClustersStatus({
        esClient: elasticsearch.client.asCurrentUser,
        clusters: clustersOfSettings(settings, remoteClusters ?? []),
        logger,
        signal: getRequestAbortedSignal(request.events.aborted$),
      }),
    };
  },
});

export const settingsRouteRepository = {
  ...getRoute,
  ...clustersStatusRoute,
  ...saveRoute,
};
