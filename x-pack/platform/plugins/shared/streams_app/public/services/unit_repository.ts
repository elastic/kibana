/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToastsStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { isHttpFetchError } from '@kbn/server-route-repository-client';
import { STREAMS_DEFAULT_UNIT_ID } from '@kbn/streams-plugin/common';
import type { APIReturnType, StreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import type { StreamsUnit } from '@kbn/streams-schema';
import { omit } from 'lodash';
import { DEFAULT_SUPPORTED_TELEMETRY, PIPELINE_ENTRY } from './unit_pipeline';
import { toPublishedUnit } from './unit_connections';

export type Unit = StreamsUnit.GetResponse;

export interface UnitRepository {
  load: () => Promise<Unit>;
  persist: (unit: Unit, secrets?: StreamsUnit.Secrets) => Promise<Unit>;
  /** Runs the checks of a Save on the server without storing anything. */
  validate: (
    unit: Unit,
    secrets: StreamsUnit.Secrets,
    signal: AbortSignal
  ) => Promise<StreamsUnit.ValidateResponse>;
}

const DEFAULT_SOURCE_ID = 'nop-input';
const DEFAULT_DESTINATION_ID = 'debug-out';
const DEFAULT_PIPELINE_ID = 'main';

/**
 * Temporary client-side default until the backend ships a canonical unit.
 * Used when GET `/internal/streams/unit/{id}` 404s, and as canvas / sources
 * table initial context before a stored unit exists.
 * TODO: Remove this once some sort of default exists: https://github.com/elastic/ingest-dev/issues/9178
 * OR the canvas can actually facilitate configuration of a full unit.
 */
export const createDefaultUnit = (): Unit => ({
  unit: {
    sources: [
      {
        id: DEFAULT_SOURCE_ID,
        name: 'Nop',
        type: 'nop',
        supported_telemetry: [...DEFAULT_SUPPORTED_TELEMETRY],
      },
    ],
    destinations: [
      {
        id: DEFAULT_DESTINATION_ID,
        name: 'Debug',
        type: 'debug',
        supported_telemetry: [...DEFAULT_SUPPORTED_TELEMETRY],
      },
    ],
    pipelines: [
      {
        id: DEFAULT_PIPELINE_ID,
        supported_telemetry: [...DEFAULT_SUPPORTED_TELEMETRY],
        config: [
          { name: PIPELINE_ENTRY.sources, value: [DEFAULT_SOURCE_ID] },
          { name: PIPELINE_ENTRY.destinations, value: [DEFAULT_DESTINATION_ID] },
        ],
      },
    ],
  },
  ui_metadata: {},
});

export const createUnitRepository = ({
  streamsRepositoryClient,
  unitId,
  toasts,
}: {
  streamsRepositoryClient: StreamsRepositoryClient;
  unitId: string;
  toasts?: ToastsStart;
}): UnitRepository => ({
  load: async () => {
    try {
      return await streamsRepositoryClient.fetch('GET /internal/streams/unit/{id}', {
        params: { path: { id: unitId } },
        signal: null,
      });
    } catch (error) {
      // Only the default unit may be missing before its first save, any other id is not found.
      if (isNotFoundError(error) && unitId === STREAMS_DEFAULT_UNIT_ID) {
        return createDefaultUnit();
      }
      throw error;
    }
  },
  persist: async (stagedUnit, secrets) => {
    // A component save (create a destination, save processing) persists the staged
    // unit while lines may be unhooked. What comes back is the unit as stored; the
    // canvas keeps its own staged copy. Creation ids are assigned by the server, never sent.
    const unit = omit(toPublishedUnit(stagedUnit), 'source_creation_ids');
    const response = await streamsRepositoryClient.fetch('PUT /internal/streams/unit/{id}', {
      params: {
        path: { id: unitId },
        body: secrets ? { ...unit, secrets } : unit,
      },
      signal: null,
    });

    if (response.api_keys_may_remain && toasts) {
      notifyApiKeysMayRemain(toasts);
    }

    if (response.ui_metadata_not_persisted) {
      toasts?.addWarning({
        title: i18n.translate('xpack.streams.unitRepository.uiMetadataNotPersistedTitle', {
          defaultMessage: 'Map layout could not be saved',
        }),
        text: i18n.translate('xpack.streams.unitRepository.uiMetadataNotPersistedText', {
          defaultMessage:
            'The unit was published, but the canvas layout could not be stored. Node positions may reset the next time the map loads.',
        }),
      });
    }

    for (const unverified of response.remote_destinations_unverified ?? []) {
      toasts?.addWarning({
        title: i18n.translate('xpack.streams.unitRepository.remoteClusterUnverifiedTitle', {
          defaultMessage: 'Could not verify the remote cluster',
        }),
        text: getRemoteClusterUnverifiedText(unverified),
      });
    }

    // Only sources this write added, so one another client stored first is never taken for ours.
    const { added_source_creation_ids: addedIds } = response;
    return addedIds && Object.keys(addedIds).length > 0
      ? { ...unit, source_creation_ids: addedIds }
      : unit;
  },
  validate: async (stagedUnit, secrets, signal) =>
    streamsRepositoryClient.fetch('POST /internal/streams/unit/{id}/_validate', {
      params: {
        path: { id: unitId },
        body: { ...omit(toPublishedUnit(stagedUnit), 'source_creation_ids'), secrets },
      },
      signal,
    }),
});

const notifyApiKeysMayRemain = (toasts: ToastsStart): void => {
  toasts.addWarning({
    title: i18n.translate('xpack.streams.unitRepository.apiKeysMayRemainTitle', {
      defaultMessage: 'Some API keys may still be active',
    }),
    text: i18n.translate('xpack.streams.unitRepository.apiKeysMayRemainText', {
      defaultMessage:
        "Not all unused API keys could be revoked, for example keys created by other users. A replaced key has the same name as the one in use, so check which is which before you revoke any in Stack Management's API keys page.",
    }),
  });
};

type RemoteDestinationUnverified = NonNullable<
  APIReturnType<'PUT /internal/streams/unit/{id}'>['remote_destinations_unverified']
>[number];

const getRemoteClusterUnverifiedText = (
  { host, reason, status }: RemoteDestinationUnverified,
  { saved }: { saved: boolean } = { saved: true }
): string => {
  switch (reason) {
    case 'unexpected_status':
      return saved
        ? i18n.translate('xpack.streams.unitRepository.remoteClusterUnverifiedStatusText', {
            defaultMessage:
              'The destination was saved, but {host} answered with HTTP {status}. Check that the cluster is reachable and the API key can write.',
            values: { host, status },
          })
        : i18n.translate('xpack.streams.unitRepository.remoteClusterUncheckedStatusText', {
            defaultMessage:
              '{host} answered with HTTP {status}. Check that the cluster is reachable and the API key can write.',
            values: { host, status },
          });
    case 'timeout':
      return saved
        ? i18n.translate('xpack.streams.unitRepository.remoteClusterUnverifiedTimeoutText', {
            defaultMessage:
              'The destination was saved, but {host} did not answer in time. Check that the cluster is reachable and the API key can write.',
            values: { host },
          })
        : i18n.translate('xpack.streams.unitRepository.remoteClusterUncheckedTimeoutText', {
            defaultMessage:
              '{host} did not answer in time. Check that the cluster is reachable and the API key can write.',
            values: { host },
          });
    case 'unreachable':
      return saved
        ? i18n.translate('xpack.streams.unitRepository.remoteClusterUnverifiedUnreachableText', {
            defaultMessage:
              'The destination was saved, but {host} could not be reached. Check that the cluster is reachable and the API key can write.',
            values: { host },
          })
        : i18n.translate('xpack.streams.unitRepository.remoteClusterUncheckedUnreachableText', {
            defaultMessage:
              '{host} could not be reached. Check that the cluster is reachable and the API key can write.',
            values: { host },
          });
  }
};

/** The unverified remote destination as the review shows it, before anything is saved. */
export const getRemoteClusterUncheckedText = (unverified: RemoteDestinationUnverified): string =>
  getRemoteClusterUnverifiedText(unverified, { saved: false });

// A proxy can answer with these while Kibana still handles the request.
const GATEWAY_ERROR_STATUSES = new Set([502, 503, 504]);

/** Kibana answered with an error, so the request has finished. Lost responses and gateway errors don't count. */
export const isKibanaErrorResponse = (error: unknown): boolean => {
  if (!isHttpFetchError(error)) {
    return false;
  }
  const statusCode = error.body?.statusCode;
  return typeof statusCode === 'number' && !GATEWAY_ERROR_STATUSES.has(statusCode);
};

export const isNotFoundError = (error: unknown): boolean =>
  isHttpFetchError(error) && error.body?.statusCode === 404;
