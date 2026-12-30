/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest } from '@hapi/boom';
import { lazySchema, z } from '@kbn/zod/v4';
import { DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import {
  MAX_SELECTED_REMOTE_CLUSTERS,
  REMOTE_CLUSTER_NAME_MAX_LENGTH,
  REMOTE_CLUSTER_NAME_PATTERN,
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

/**
 * Reading the settings needs the app's read privilege; changing them, the remote clusters one. That
 * one is checked besides when reading, to show the remote clusters only to who can change the
 * settings, and is not required.
 */
const READ_SECURITY = {
  authz: {
    requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read],
    extendedPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manageRemoteClusters],
  },
};
const WRITE_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manageRemoteClusters] },
};

const getRoute = createDigitalExperienceServerRoute({
  endpoint: SETTINGS_GET_ENDPOINT,
  options: OPTIONS,
  security: READ_SECURITY,
  handler: async ({
    context,
    request,
    logger,
    isCrossProjectSearch,
  }): Promise<RemoteClustersSettingsResponse> => {
    const { savedObjects, elasticsearch } = await context.core;
    const [settings, remoteClusters] = await Promise.all([
      getRemoteClustersSettings(savedObjects.client),
      getRemoteClusters(elasticsearch.client.asInternalUser, logger),
    ]);
    // The remote clusters are read as the internal user, which can see them without the monitor
    // privilege: users who only read are told the ones the views search, not the rest to pick from.
    // Without security there is no privilege check, `authzResult` is not set, and everyone can
    // change the settings, so only an explicit denial limits the list.
    const canManage =
      request.authzResult?.[DIGITAL_EXPERIENCE_API_PRIVILEGES.manageRemoteClusters] !== false;
    const selected = new Set(settings.selectedRemoteClusters);
    return {
      settings,
      // Left out when `_remote/info` can't be read, so the browser resolves the selection as the
      // server does, with every selected cluster searched, and not as if there were none.
      remoteClusters: remoteClusters?.filter(
        ({ name }) => canManage || (!settings.useAllRemoteClusters && selected.has(name))
      ),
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
          .array(
            z.string().min(1).max(REMOTE_CLUSTER_NAME_MAX_LENGTH).regex(REMOTE_CLUSTER_NAME_PATTERN)
          )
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
    // The settings choose nothing under cross-project search, and a selection saved then would
    // search clusters nobody picked once it is turned off.
    if (isCrossProjectSearch()) {
      throw badRequest('Remote clusters are not selected under cross-project search');
    }
    const { savedObjects, elasticsearch } = await context.core;
    const [settings, remoteClusters] = await Promise.all([
      saveRemoteClustersSettings(savedObjects.client, params.body),
      getRemoteClusters(elasticsearch.client.asInternalUser, logger),
    ]);
    return {
      settings,
      remoteClusters,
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
    const clusters = await getRemoteClustersStatus({
      esClient: elasticsearch.client.asCurrentUser,
      clusters: clustersOfSettings(settings, remoteClusters ?? []),
      logger,
      signal: getRequestAbortedSignal(request.events.aborted$),
    });
    // With every remote cluster searched, the names come from `_remote/info`, which the internal
    // user reads without the `monitor` privilege: users who only read are told the clusters their
    // own search reached, not those they can't search or that are down. A cluster with no answer
    // from the search (`hasSessionSummaries` is `null`) was not reached, even when a failed probe
    // leaves it shown as up, so its name stays hidden.
    const canManage =
      request.authzResult?.[DIGITAL_EXPERIENCE_API_PRIVILEGES.manageRemoteClusters] !== false;
    return {
      clusters:
        canManage || !settings.useAllRemoteClusters
          ? clusters
          : clusters.filter(
              ({ isConnected, hasSessionSummaries }) => isConnected && hasSessionSummaries !== null
            ),
    };
  },
});

export const settingsRouteRepository = {
  ...getRoute,
  ...clustersStatusRoute,
  ...saveRoute,
};
