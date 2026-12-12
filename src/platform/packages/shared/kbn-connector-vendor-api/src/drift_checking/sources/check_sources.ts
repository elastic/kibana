/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { UpdateVendorApiResult } from '../../record_connectors/record/update_vendor_api_types';
import type { DriftProblem } from '../../shared/common/problems';
import type { ResponseProblems } from './response_problems';
import { updateVendorApi } from '../../record_connectors/record/update_vendor_api';
import { offlineFetch, SILENT_LOG } from '../../shared/common/vendor_api_files';
import { problemsOfFailure, responseProblemsOf } from './response_problems';
import { eventProblemsOf } from '../../record_connectors/events/check_event_fixtures';
import { errorMessage } from '../../emulator/schema/error_message';
import type { NewerSource, SourceDrift } from '../drift_types';
import type { NewerVersion } from './newer_version';
import type { ManifestSource, VendorApiManifest } from '../../shared/common/manifest';
import type { VendorApiLog } from '../../shared/common/vendor_api_files';
import { findNewerVersion, newerUrlOf } from './newer_version';
import { protocolFormat } from './compare_with_latest';
import { createSpecLoadersOnce } from '../../shared/spec/spec_loaders';
import { isProtocolFormat } from '../../shared/common/manifest';

/** The committed artifacts re-recorded offline, and how the handlers handle responses there. */
export interface SnapshotCheck {
  readonly result?: UpdateVendorApiResult;
  /** Why recording failed, when it did. */
  readonly failure?: DriftProblem[];
  /** The recording's problems, then the response handling ones. */
  readonly problems: readonly string[];
  readonly responses: ResponseProblems;
  /** What the event checks find against the snapshots, which a later run leaves out as known. */
  readonly events: readonly string[];
}

export const checkSnapshot = async (
  connector: ConnectorSpec,
  directory: string,
  now: () => Date
): Promise<SnapshotCheck> => {
  const recorded = await updateVendorApi({
    connector,
    directory,
    check: true,
    trackFields: true,
    fetchText: offlineFetch('drift detection records the snapshots offline'),
    now,
    log: SILENT_LOG,
  }).then(
    (result) => ({ result, problems: result.problems }),
    (error) => ({ failure: problemsOfFailure(error), problems: [errorMessage(error)] })
  );
  const responses = await responseProblemsOf(connector, directory);
  const events = await eventProblemsOf(connector, directory);
  return {
    ...recorded,
    problems: [...recorded.problems, ...responses.all, ...events],
    responses,
    events,
  };
};

interface SourceChecks {
  /** The sources that are captured, or whose spec didn't load. */
  readonly sources: Record<string, SourceDrift>;
  readonly newerVersions: Record<string, NewerVersion>;
  /** The sources whose `latest` page failed to name a version, and why. */
  readonly newerVersionErrors: Record<string, string>;
}

// Per source, at the same time: whether its spec loads, and whether its vendor names a newer
// version. A captured source is neither fetched, as that would only answer 401, nor has a
// `latest`. A page that fails to name a version is a problem with the page, which a warning
// reports; it is not news about the vendor's API, so it doesn't open an issue.
export const checkSources = async ({
  connector,
  manifest,
  loadError,
  fetchLatestPage,
  log,
}: {
  readonly connector: ConnectorSpec;
  readonly manifest: VendorApiManifest;
  readonly loadError: (source: ManifestSource) => Promise<string | undefined>;
  readonly fetchLatestPage: (url: string) => Promise<string>;
  readonly log: VendorApiLog;
}): Promise<SourceChecks> => {
  const checks = await Promise.all(
    Object.entries(manifest.sources).map(async ([name, source]) => {
      const { latest: where } = source;
      const [error, newer] = await Promise.all([
        source.captured ? undefined : loadError(source),
        where
          ? findNewerVersion({ url: source.url, latest: where }, fetchLatestPage).then(
              (version) => ({ version }),
              (pageError: unknown) => ({ pageError: errorMessage(pageError) })
            )
          : undefined,
      ]);
      return { name, source, error, newer };
    })
  );
  const result: SourceChecks = { sources: {}, newerVersions: {}, newerVersionErrors: {} };
  for (const { name, source, error, newer } of checks) {
    if (source.captured) {
      // It is reported even when another source can't be fetched.
      result.sources[name] = { status: 'captured' };
    } else if (error !== undefined) {
      log.warning(`${connector.metadata.id}: ${name} at ${source.url} didn't load: ${error}`);
      result.sources[name] = {
        status: 'unreachable',
        error,
        url: source.url,
        ...protocolFormat(source.format),
      };
    }
    if (newer && 'pageError' in newer) {
      log.warning(
        `${connector.metadata.id}: couldn't check ${name} for a newer version: ${newer.pageError}`
      );
      result.newerVersionErrors[name] = newer.pageError;
    } else if (newer?.version) {
      result.newerVersions[name] = newer.version;
    }
  }
  return result;
};

// Every source of the manifest, as compared or else as not compared, with whether it is pinned
// and what its newer version check found.
export const checkedSourcesOf = (
  manifest: VendorApiManifest,
  compared: Readonly<Record<string, SourceDrift>>,
  { newerVersions = {}, newerVersionErrors = {} }: Partial<SourceChecks> = {}
): Record<string, SourceDrift> =>
  Object.fromEntries(
    Object.entries(manifest.sources).map(([name, { url, pinned, format }]) => [
      name,
      {
        ...(compared[name] ?? { status: 'not-compared', url, ...protocolFormat(format) }),
        ...(pinned ? { pinned } : {}),
        ...(name in newerVersions ? { newerVersion: newerVersions[name] } : {}),
        ...(name in newerVersionErrors ? { newerVersionError: newerVersionErrors[name] } : {}),
      },
    ])
  );

// Where each source with a newer version would move to.
export const movesOf = (
  manifest: VendorApiManifest,
  newerVersions: Readonly<Record<string, NewerVersion>>
): Record<string, NewerSource> => {
  const moves: Record<string, NewerSource> = {};
  for (const [name, version] of Object.entries(newerVersions)) {
    const { url, latest: where } = manifest.sources[name];
    if (where) {
      moves[name] = {
        ...version,
        url: newerUrlOf({ url, latest: where }, version.latest, version.match),
        ...(where.sentByConnector ? { sentByConnector: true as const } : {}),
      };
    }
  }
  return moves;
};

// Each document is fetched and each spec loaded once, for the reachability check and the
// recordings alike.
export const createSourceLoading = (fetchText: (url: string) => Promise<string>) => {
  const fetched = new Map<string, Promise<string>>();
  const fetchOnce = (url: string) => {
    const text = fetched.get(url) ?? fetchText(url);
    fetched.set(url, text);
    return text;
  };
  const loaders = createSpecLoadersOnce();
  // Why a source's spec doesn't load, if it doesn't, loading it as recording would.
  const loadError = async (source: ManifestSource): Promise<string | undefined> => {
    try {
      await (isProtocolFormat(source.format)
        ? loaders.protocol({
            url: source.url,
            fetchText: fetchOnce,
            format: source.format,
            endpoints: source.endpoints ?? [],
            tools: source.tools,
            pages: source.pages,
          })
        : loaders.vendor(source.url, fetchOnce, source));
      return undefined;
    } catch (error) {
      return errorMessage(error);
    }
  };
  return { fetchOnce, loaders, loadError };
};
