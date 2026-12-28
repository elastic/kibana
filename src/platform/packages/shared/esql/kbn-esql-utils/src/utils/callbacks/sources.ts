/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import {
  type ESQLSourceResult,
  SOURCES_AUTOCOMPLETE_PATHS,
  SOURCES_BY_NAME_ROUTE,
  SOURCES_TYPES,
} from '@kbn/esql-types';
import type { ILicense } from '@kbn/licensing-types';

const INTEGRATIONS_API = '/api/fleet/epm/packages/installed';
const API_VERSION = '2023-10-31';

interface IntegrationsResponse {
  items: Array<{
    name: string;
    title?: string;
    dataStreams: Array<{
      name: string;
      title?: string;
    }>;
  }>;
}
const fetchIndices = (
  core: Pick<CoreStart, 'http'>,
  scope: keyof typeof SOURCES_AUTOCOMPLETE_PATHS,
  signal?: AbortSignal,
  projectRouting?: string
): Promise<ESQLSourceResult[]> =>
  core.http.get<ESQLSourceResult[]>(SOURCES_AUTOCOMPLETE_PATHS[scope], {
    signal,
    query: projectRouting ? { projectRouting } : undefined,
  });

/**
 * Fetches the list of indices, aliases, and data streams from the Elasticsearch cluster.
 * @param core The core start contract to make HTTP requests.
 * @param areRemoteIndicesAvailable A boolean indicating if remote indices should be included.
 * @param signal Optional AbortSignal to cancel the request.
 * @param projectRouting Optional CPS project routing value forwarded to the server so that index
 *   resolution reflects the project picker selection or an explicit `SET project_routing`
 *   pre-statement. `SET project_routing` takes precedence over the picker value.
 * @returns A promise that resolves to an array of ESQLSourceResult objects.
 */
export const getIndicesList = async (
  core: Pick<CoreStart, 'http'>,
  areRemoteIndicesAvailable: boolean,
  signal?: AbortSignal,
  projectRouting?: string
): Promise<ESQLSourceResult[]> =>
  fetchIndices(core, areRemoteIndicesAvailable ? 'all' : 'local', signal, projectRouting).catch(
    (error) => {
      if (signal?.aborted) return [];
      // eslint-disable-next-line no-console
      console.error('Failed to fetch the sources', error);
      return [];
    }
  );

const areRemoteIndicesAvailable = async (
  getLicense: (() => Promise<ILicense | undefined>) | undefined
): Promise<boolean> => (await getLicense?.())?.getFeature('ccr')?.isAvailable ?? false;

/**
 * Fetches integrations with active data streams from the Fleet API
 * @param core The core start contract to make HTTP requests and access application capabilities.
 * @returns A promise that resolves to an array of ESQLSourceResult objects.
 */
const getIntegrations = async (
  core: Pick<CoreStart, 'application' | 'http'>,
  signal?: AbortSignal
): Promise<ESQLSourceResult[]> => {
  const fleetCapabilities = core.application.capabilities.fleet;
  if (!fleetCapabilities?.read) {
    return [];
  }
  // Ideally we should use the Fleet plugin constants to fetch the integrations
  // import { EPM_API_ROUTES, API_VERSIONS } from '@kbn/fleet-plugin/common';
  // but it complicates things as we need to use an x-pack plugin as dependency to get 2 constants
  // and this needs to be done in various places in the codebase which use the editor
  // https://github.com/elastic/kibana/issues/186061
  const response = (await core.http
    .get(INTEGRATIONS_API, {
      query: { showOnlyActiveDataStreams: true },
      version: API_VERSION,
      signal,
    })
    .catch((error) => {
      if (signal?.aborted) return undefined;
      // eslint-disable-next-line no-console
      console.error('Failed to fetch integrations', error);
    })) as IntegrationsResponse;

  return (
    response?.items
      ?.filter(({ dataStreams }) => dataStreams.length)
      .map((source) => ({
        name: source.name,
        hidden: false,
        title: source.title,
        dataStreams: source.dataStreams,
        type: SOURCES_TYPES.INTEGRATION,
      })) ?? []
  );
};

/** Fetches ESQL sources including indices, aliases, data streams, and integrations.
 * @param core The core start contract to make HTTP requests and access application capabilities.
 * @param getLicense An optional function to retrieve the current license information.
 * @param enrichSources Optional function to enrich or transform the list of sources before
 *   returning them (e.g. to add stream descriptions, links, or custom types).
 * @param signal Optional AbortSignal to cancel the request.
 * @param projectRouting Optional CPS project routing value forwarded to the server so that index
 *   resolution reflects the project picker selection or an explicit `SET project_routing`
 *   pre-statement. `SET project_routing` takes precedence over the picker value.
 * @returns A promise that resolves to an array of ESQLSourceResult objects.
 */
export const getESQLSources = async (
  core: Pick<CoreStart, 'application' | 'http'>,
  getLicense: (() => Promise<ILicense | undefined>) | undefined,
  enrichSources?: (sources: ESQLSourceResult[]) => Promise<ESQLSourceResult[]>,
  signal?: AbortSignal,
  projectRouting?: string
): Promise<ESQLSourceResult[]> => {
  const [allIndices, integrations] = await Promise.all([
    getIndicesList(core, await areRemoteIndicesAvailable(getLicense), signal, projectRouting),
    getIntegrations(core, signal),
  ]);
  let sources = [...allIndices, ...integrations];

  if (enrichSources) {
    sources = await enrichSources(sources);
  }

  return sources;
};

interface GetESQLSourcesByLocationParams {
  core: Pick<CoreStart, 'application' | 'http'>;
  getLicense?: () => Promise<ILicense | undefined>;
  enrichSources?: (sources: ESQLSourceResult[]) => Promise<ESQLSourceResult[]>;
  signal?: AbortSignal;
  projectRouting?: string;
}

export interface ESQLSourcesByLocation {
  /** The local indices, aliases and data streams, and the integrations. Rejects when the local indices cannot be fetched. */
  local: Promise<ESQLSourceResult[]>;
  /** The sources of the remote clusters, not enriched. Rejects when they cannot be fetched. */
  remote: Promise<ESQLSourceResult[]>;
}

/**
 * Fetches the local and the remote sources with separate requests, so that the local ones can be
 * used before the remote clusters have answered. With a project routing everything is fetched in
 * one request and returned as local.
 *
 * Only the local sources are enriched: enrichers describe sources of this cluster, and with many
 * remote clusters the remote list can hold hundreds of thousands of names.
 */
export const getESQLSourcesByLocation = ({
  core,
  getLicense,
  enrichSources,
  signal,
  projectRouting,
}: GetESQLSourcesByLocationParams): ESQLSourcesByLocation => {
  if (projectRouting) {
    return {
      local: getESQLSources(core, getLicense, enrichSources, signal, projectRouting),
      remote: Promise.resolve([]),
    };
  }

  return {
    local: Promise.all([fetchIndices(core, 'local', signal), getIntegrations(core, signal)]).then(
      ([indices, integrations]) => {
        const sources = [...indices, ...integrations];
        return enrichSources ? enrichSources(sources) : sources;
      }
    ),
    remote: areRemoteIndicesAvailable(getLicense).then((isAvailable) =>
      isAvailable ? fetchIndices(core, 'remote', signal) : []
    ),
  };
};

interface GetESQLSourcesByNameParams {
  core: Pick<CoreStart, 'http'>;
  names: string[];
  getLicense?: () => Promise<ILicense | undefined>;
  signal?: AbortSignal;
  projectRouting?: string;
}

/** Fetches the indices, aliases, and data streams that exist among the given names. */
export const getESQLSourcesByName = async ({
  core,
  names,
  getLicense,
  signal,
  projectRouting,
}: GetESQLSourcesByNameParams): Promise<ESQLSourceResult[]> => {
  const scope = (await areRemoteIndicesAvailable(getLicense)) ? 'all' : 'local';

  return core.http.post<ESQLSourceResult[]>(SOURCES_BY_NAME_ROUTE, {
    body: JSON.stringify({
      names,
      scope,
      projectRouting,
    }),
    signal,
  });
};
