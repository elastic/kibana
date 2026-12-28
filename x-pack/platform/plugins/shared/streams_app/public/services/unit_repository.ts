/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import type { ToastsStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { isHttpFetchError } from '@kbn/server-route-repository-client';
import {
  STREAMS_DEFAULT_UNIT_ID,
  UNIT_CHANGED_CODE,
  UNIT_REJECTED_BEFORE_WRITE_CODE,
} from '@kbn/streams-plugin/common';
import type { APIReturnType, StreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import { isRecord, streamsUnitRevisionSchema, type StreamsUnit } from '@kbn/streams-schema';
import { DEFAULT_SUPPORTED_TELEMETRY, PIPELINE_ENTRY } from './unit_pipeline';
import { toPublishedUnit } from './unit_connections';

export type Unit = StreamsUnit.GetResponse;

/** The stored unit is not the one this screen loaded or saved. */
export interface UnitConflict {
  currentRevision: StreamsUnit.Revision;
}

/** Replaces the stored unit only while it has the revision the user chose to overwrite. */
export interface UnitPersistOptions {
  confirmedRevision: StreamsUnit.Revision;
}

export interface UnitRepository {
  load: () => Promise<Unit>;
  persist: (
    unit: Unit,
    secrets?: StreamsUnit.Secrets,
    options?: UnitPersistOptions
  ) => Promise<Unit>;
  /** Runs the checks of a Save on the server without storing anything. */
  validate: (
    unit: Unit,
    secrets: StreamsUnit.Secrets,
    signal: AbortSignal
  ) => Promise<StreamsUnit.ValidateResponse>;
  /** Reads the stored revision and returns a conflict when it is not the one this screen holds. */
  getStoredUnitChange: (signal: AbortSignal) => Promise<UnitConflict | undefined>;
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

export const isUnitRevision = (value: unknown): value is string =>
  streamsUnitRevisionSchema.safeParse(value).success;

const createUnknownRevisionError = (): Error =>
  new Error(
    i18n.translate('xpack.streams.unitRepository.unknownRevisionErrorMessage', {
      defaultMessage:
        'Kibana could not confirm which version of the Map is saved. Reload the page and try again.',
    })
  );

// A check can run before any load, so only _validate may leave the revision out.
const getValidateBody = (
  unit: Unit,
  secrets: StreamsUnit.Secrets | undefined,
  expectedRevision: StreamsUnit.Revision | undefined
): StreamsUnit.UpsertRequest => ({
  unit: unit.unit,
  ui_metadata: unit.ui_metadata,
  ...(secrets ? { secrets } : {}),
  ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}),
});

const getPersistBody = (
  unit: Unit,
  secrets: StreamsUnit.Secrets | undefined,
  expectedRevision: StreamsUnit.Revision
): StreamsUnit.UpsertRequest => ({
  ...getValidateBody(unit, secrets, undefined),
  expected_revision: expectedRevision,
});

export const createUnitRepository = ({
  streamsRepositoryClient,
  unitId,
  toasts,
}: {
  streamsRepositoryClient: StreamsRepositoryClient;
  unitId: string;
  toasts?: ToastsStart;
}): UnitRepository => {
  // undefined until a load or save is accepted, null while the default unit is known to be missing.
  let revision: StreamsUnit.Revision | undefined;
  let lastRequest = 0;
  let acceptedRequest = 0;

  // A load or save started before the last accepted one settles too late to replace its revision.
  const accept = (request: number, nextRevision: StreamsUnit.Revision | undefined): void => {
    if (request > acceptedRequest) {
      acceptedRequest = request;
      revision = nextRevision;
    }
  };

  const readStoredUnit = async (
    signal: AbortSignal | null
  ): Promise<{ unit: Unit; revision: StreamsUnit.Revision }> => {
    let response: APIReturnType<'GET /internal/streams/unit/{id}'>;
    try {
      response = await streamsRepositoryClient.fetch('GET /internal/streams/unit/{id}', {
        params: { path: { id: unitId } },
        signal,
      });
    } catch (error) {
      // Only the default unit may be missing before its first save, any other id is not found.
      if (isNotFoundError(error) && unitId === STREAMS_DEFAULT_UNIT_ID) {
        return { unit: createDefaultUnit(), revision: null };
      }
      throw error;
    }
    const { unit, ui_metadata: uiMetadata, revision: storedRevision } = response;
    if (!isUnitRevision(storedRevision)) {
      throw createUnknownRevisionError();
    }
    return { unit: { unit, ui_metadata: uiMetadata }, revision: storedRevision };
  };

  return {
    load: async () => {
      const request = ++lastRequest;
      const stored = await readStoredUnit(null);
      accept(request, stored.revision);
      return stored.unit;
    },
    persist: async (stagedUnit, secrets, options) => {
      const expectedRevision = options ? options.confirmedRevision : revision;
      // A PUT without expected_revision replaces any stored unit, so no save goes out without one.
      if (revision === undefined || expectedRevision === undefined) {
        throw createUnknownRevisionError();
      }
      const request = ++lastRequest;
      // Lines may be unhooked in the staged unit, so only its published form is sent and returned.
      const unit = toPublishedUnit(stagedUnit);
      const response = await streamsRepositoryClient.fetch('PUT /internal/streams/unit/{id}', {
        params: {
          path: { id: unitId },
          body: getPersistBody(unit, secrets, expectedRevision),
        },
        signal: null,
      });
      // The save landed either way, but without a usable revision the next one needs a reload.
      accept(request, isUnitRevision(response.revision) ? response.revision : undefined);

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

      return unit;
    },
    validate: async (stagedUnit, secrets, signal) =>
      streamsRepositoryClient.fetch('POST /internal/streams/unit/{id}/_validate', {
        params: {
          path: { id: unitId },
          body: getValidateBody(toPublishedUnit(stagedUnit), secrets, revision),
        },
        signal,
      }),
    getStoredUnitChange: async (signal) => {
      const baseline = revision;
      if (baseline === undefined) {
        throw createUnknownRevisionError();
      }
      const { revision: storedRevision } = await readStoredUnit(signal);
      return storedRevision === baseline ? undefined : { currentRevision: storedRevision };
    },
  };
};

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

/** The unverified-remote text for a check before Save, which has saved nothing. */
export const getRemoteClusterUncheckedText = (unverified: RemoteDestinationUnverified): string =>
  getRemoteClusterUnverifiedText(unverified, { saved: false });

// A proxy can answer with these while Kibana still handles the request.
const GATEWAY_ERROR_STATUSES = new Set([502, 503, 504]);

/**
 * Kibana answered with an error, so the request has finished. Lost responses and gateway errors
 * don't count, unless Kibana marked the gateway status as sent before any write.
 */
export const isKibanaErrorResponse = (error: unknown): boolean => {
  if (!isHttpFetchError(error)) {
    return false;
  }
  const statusCode = error.body?.statusCode;
  if (typeof statusCode !== 'number') {
    return false;
  }
  return (
    !GATEWAY_ERROR_STATUSES.has(statusCode) ||
    get(error.body, 'attributes.data.code') === UNIT_REJECTED_BEFORE_WRITE_CODE
  );
};

export const isNotFoundError = (error: unknown): boolean =>
  isHttpFetchError(error) && error.body?.statusCode === 404;

/** The stored revision from a refused save of a changed unit, read before the error is formatted. */
export const getUnitConflict = (error: unknown): UnitConflict | undefined => {
  if (!isHttpFetchError(error) || error.body?.statusCode !== 409) {
    return undefined;
  }
  const data: unknown = get(error.body, 'attributes.data');
  if (!isRecord(data) || data.code !== UNIT_CHANGED_CODE) {
    return undefined;
  }
  const { current_revision: currentRevision } = data;
  return currentRevision === null || isUnitRevision(currentRevision)
    ? { currentRevision }
    : undefined;
};
