/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import type { OverlayDocument } from '../emulator/protocols/openapi/overlay/apply_overlay';
import { MANIFEST, readManifest } from '../shared/common/vendor_api_files';
import { driftCoverageOf } from './drift_coverage';
import type { VendorApiManifest } from '../shared/common/manifest';
import { readOverlay } from '../shared/spec/load_vendor_specs';
import type { DiffSpecs } from './spec_diff/run_oasdiff';
import { createOasdiff } from './spec_diff/run_oasdiff';
import type { NewerVersion } from './sources/newer_version';
import { recordedActionsOf } from '../record_connectors/contract/recorded_actions';
import { errorMessage } from '../emulator/schema/error_message';
import type {
  ConnectorDrift,
  DetectDriftOptions,
  NewerVersionCheck,
  SourceDrift,
} from './drift_types';
import { outcomeOf, refreshOutcomeOf, verdictOf } from './actions/review_drift';
import { compareWithLatest } from './sources/compare_with_latest';
import type { LatestComparison } from './sources/compare_with_latest';
import type { SnapshotCheck } from './sources/check_sources';
import {
  checkedSourcesOf,
  checkSnapshot,
  checkSources,
  createSourceLoading,
  movesOf,
} from './sources/check_sources';
import { describeAction, describeStaleCorrection } from './actions/describe_action';
import { verifyEnumValues } from './actions/verify_enum_values';
import { withSourceCredentials } from '../shared/spec/source_credentials';
/** What every comparison of one connector shares. */
interface DriftContext extends Pick<DetectDriftOptions, 'connector' | 'folder' | 'now' | 'log'> {
  readonly manifest: VendorApiManifest;
  readonly snapshot: SnapshotCheck;
  readonly checkedAt: string;
  readonly overlay?: OverlayDocument;
  readonly newerVersions: Readonly<Record<string, NewerVersion>>;
  readonly sourceLoading: ReturnType<typeof createSourceLoading>;
  readonly diff: DiffSpecs;
}

// The drift against one comparison: the latest specs, or the newer versions.
const driftOf = async (
  { connector, manifest, snapshot, checkedAt, folder, overlay }: DriftContext,
  comparison: LatestComparison | undefined,
  sourcesOf: Readonly<Record<string, SourceDrift>>
): Promise<ConnectorDrift> => {
  const latestSpecs = comparison?.result?.specs;
  const serversCorrection = overlay?.actions.findIndex(({ target }) =>
    /^\$\.servers\b/.test(target.trim())
  );
  const described = Object.keys(recordedActionsOf(connector))
    .sort()
    .map((action) =>
      describeAction({
        action,
        manifest,
        snapshotResult: snapshot.result,
        latestResult: comparison?.result,
        snapshotSpecs: snapshot.result?.specs,
        latestSpecs,
        snapshotResponseProblems: snapshot.responses.byAction,
        latestResponseProblems: comparison?.responseProblems,
      })
    );
  // The values an enum gained are run against the regenerated artifacts, which tell whether the
  // handlers cope with them.
  const actions = comparison?.copy
    ? await verifyEnumValues({ connector, directory: comparison.copy, actions: described })
    : described;
  const drift = {
    connector: connector.metadata.id,
    sources: sourcesOf,
    operationsChanged: comparison?.operationsChanged ?? false,
    snapshotProblems: snapshot.problems,
    ...(comparison ? { latestProblems: comparison.problems } : {}),
    verdict: verdictOf(snapshot.problems, comparison?.problems),
    displayName: connector.metadata.displayName,
    ...(folder === undefined ? {} : { folder }),
    checkedAt,
    actions,
    coverage: driftCoverageOf(manifest, actions),
    otherProblems: {
      snapshot: snapshot.result?.otherProblems ?? snapshot.failure ?? [],
      ...(comparison
        ? { latest: comparison.result?.otherProblems ?? comparison.failure ?? [] }
        : {}),
    },
    staleCorrections: (comparison?.result?.staleOverlayActions ?? []).map((index) =>
      describeStaleCorrection(index, overlay, latestSpecs)
    ),
    ...(serversCorrection === undefined || serversCorrection < 0 ? {} : { serversCorrection }),
  };
  return { ...drift, outcome: outcomeOf(drift) };
};

const compareWith = (
  { connector, now, diff, snapshot, sourceLoading: { loaders, fetchOnce } }: DriftContext,
  options: Pick<
    Parameters<typeof compareWithLatest>[0],
    'directory' | 'manifest' | 'moved' | 'keep'
  >
): Promise<LatestComparison> =>
  compareWithLatest({
    connector,
    loaders,
    fetchText: fetchOnce,
    now,
    diff,
    knownResponseProblems: new Set(snapshot.responses.keys),
    ...options,
  });

/**
 * The connector against the newer versions, as if its sources had moved to them, compared with
 * the artifacts regenerated from the latest specs in `baseline`: what moving changes on top of the
 * refresh, which stays the same from week to week while neither version changes.
 */
const checkNewer = async (
  context: DriftContext,
  baseline: string,
  skipped?: string
): Promise<NewerVersionCheck> => {
  const { connector, manifest, newerVersions, log, sourceLoading } = context;
  const moves = movesOf(manifest, newerVersions);
  const sentByConnector = Object.values(moves).some((move) => move.sentByConnector === true);
  if (skipped !== undefined) {
    return { sources: moves, validates: false, sentByConnector, error: skipped };
  }
  const moved: VendorApiManifest = {
    ...manifest,
    sources: {
      ...manifest.sources,
      ...Object.fromEntries(
        Object.entries(moves).map(([name, { url }]) => [name, { ...manifest.sources[name], url }])
      ),
    },
  };
  const loadErrors = await Promise.all(
    Object.entries(moves).map(async ([name, { url }]) => ({
      name,
      url,
      error: await sourceLoading.loadError(moved.sources[name]),
    }))
  );
  const unloaded = loadErrors.find(({ error }) => error !== undefined);
  if (unloaded) {
    const { name, url, error } = unloaded;
    log.warning(
      `${connector.metadata.id}: the newer version of ${name} at ${url} didn't load: ${error}`
    );
    return {
      sources: moves,
      validates: false,
      sentByConnector,
      error: `${name} at ${url} didn't load: ${error}`,
    };
  }
  // Whatever goes wrong here is about the newer versions, not the connector's latest specs.
  try {
    const comparison = await compareWith(context, {
      directory: baseline,
      manifest: (await readManifest(baseline)) ?? manifest,
      moved,
      keep: true,
    });
    try {
      const drift = await driftOf(context, comparison, checkedSourcesOf(moved, comparison.sources));
      const validates = refreshOutcomeOf(drift) !== 'issue';
      return { sources: moves, validates, sentByConnector, drift };
    } finally {
      if (comparison.copy) {
        await fs.rm(comparison.copy, { recursive: true, force: true });
      }
    }
  } catch (error) {
    log.warning(
      `${connector.metadata.id}: couldn't check the newer versions: ${errorMessage(error)}`
    );
    return { sources: moves, validates: false, sentByConnector, error: errorMessage(error) };
  }
};

/**
 * Compares a connector's committed `vendor_api` artifacts with the latest vendor specs: records
 * the actions against both (the latest in a temporary copy, so nothing is written), classifies
 * how each spec changed for the operations the connector calls, and says whether that needs a
 * refresh PR or an issue.
 */
export const detectDrift = async ({
  connector,
  directory,
  fetchText: plainFetchText,
  fetchWithHeaders,
  postJson,
  postForm,
  fetchLatestPage = plainFetchText,
  now,
  log,
  diff = createOasdiff(),
  folder,
}: DetectDriftOptions): Promise<ConnectorDrift> => {
  const manifest = await readManifest(directory);
  if (manifest === undefined) {
    throw new Error(`${connector.metadata.id} has no ${MANIFEST}`);
  }
  const hasCredentials = Object.values(manifest.sources).some(
    ({ authenticated }) => authenticated !== undefined
  );
  if (hasCredentials && fetchWithHeaders === undefined) {
    throw new Error(
      `${connector.metadata.id} has an authenticated source, so it needs fetchWithHeaders`
    );
  }
  const fetchText =
    hasCredentials && fetchWithHeaders
      ? withSourceCredentials({ manifest, fetchWith: fetchWithHeaders, post: postJson, postForm })
      : plainFetchText;
  const checkedAt = now().toISOString();
  const snapshot = await checkSnapshot(connector, directory, now);
  const sourceLoading = createSourceLoading(fetchText);
  const sourceChecks = await checkSources({
    connector,
    manifest,
    loadError: sourceLoading.loadError,
    fetchLatestPage,
    log,
  });
  const { newerVersions } = sourceChecks;
  const context: DriftContext = {
    connector,
    folder,
    now,
    log,
    manifest,
    snapshot,
    checkedAt,
    overlay: await readOverlay(directory),
    newerVersions,
    sourceLoading,
    diff,
  };

  // The regenerated artifacts stay for the actions to run against, and as what the newer versions
  // are compared with.
  const latest = Object.values(sourceChecks.sources).some(({ status }) => status === 'unreachable')
    ? undefined
    : await compareWith(context, { directory, manifest, keep: true });
  // When another source didn't load there is no comparison, so the sources that did load are
  // reported as not compared rather than left out.
  const checked = checkedSourcesOf(manifest, latest?.sources ?? sourceChecks.sources, sourceChecks);
  // Only once the latest specs compared: with a source unreachable, the connector has an issue
  // anyway. When they need an issue, nothing moves either, so the newer versions only get URLs.
  try {
    const current = await driftOf(context, latest, checked);
    if (!latest?.copy || Object.keys(newerVersions).length === 0) {
      return current;
    }
    const newer = await checkNewer(
      context,
      latest.copy,
      refreshOutcomeOf(current) === 'issue'
        ? 'Not checked, as the latest specs need an issue first.'
        : undefined
    );
    return { ...current, newer };
  } finally {
    if (latest?.copy) {
      await fs.rm(latest.copy, { recursive: true, force: true });
    }
  }
};
