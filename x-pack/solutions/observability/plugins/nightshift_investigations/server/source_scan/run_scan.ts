/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { scanData, type DataScanEsClient, type DataScanSearch } from '../data_scan/scan_data';
import type { OwnershipClient } from '../ownership/ownership_client';
import type { WikiPageStore } from '../wiki/page_store';
import type { CallGithubTool } from '../github/import_github';
import { suggestOwnersFromGithub, type GithubOwnerLookup } from '../github/find_service_owner';
import { scanGithub, type GithubScanOptions } from '../github/scan_github';
import { importFromPagerDuty } from '../pagerduty/import_pagerduty';
import type { PagerDutyClient } from '../pagerduty/pagerduty_client';
import { importFromRootly } from '../rootly/import_rootly';
import type { RootlyClient } from '../rootly/rootly_client';
import { runAgentWeave } from '../weave/agent_weave_run';
import type { AgentWeavePropose } from '../weave/agent_weave';
import { suggestOwnersFromRecords } from '../weave/suggest_owners';
import { suggestOwnersByLocation } from '../weave/suggest_owners_by_location';
import { runWeave } from '../weave/weave';
import type { ScanRunner } from './scan_jobs';
import { scanOwnership, scanWikiStore } from './scan_writes';

interface Shared {
  ownership: OwnershipClient;
  request: KibanaRequest;
  connectorId: string;
  /** Display name of the connector at scan start (stamped on observations). */
  connectorName?: string;
  logger: Logger;
  /** The `service.name` values in the data, for the weave after the scan. Optional. */
  getObservedNames?: () => Promise<string[]>;
  /** The longest the weave after the scan may take. */
  weaveTimeoutMs?: number;
  /**
   * Agent-assisted weave after deterministic exact linking. Optional: without it, only the
   * string-rule weave runs. Injected by callers that can reach the space's Nightshift model.
   */
  agentWeavePropose?: AgentWeavePropose;
  /**
   * How to reach GitHub, when the person has a connector for it. After the weave, every service
   * still without an owner is looked up there. Optional: without it that step is skipped.
   */
  getGithubOwnerLookup?: () => Promise<GithubOwnerLookup | undefined>;
}

/**
 * Runs the scan, then the weave: the records this scan wrote are linked with what other sources
 * found. Only after a scan that finished (not stopped); bounded in time, and a weave that fails is
 * logged and never fails the scan. Its counts and a note land in the scan's status. After the
 * exact weave, an optional agent pass proposes leftover Same as? / safe merges.
 */
export const withWeave =
  (
    run: ScanRunner,
    {
      ownership,
      request,
      logger,
      getObservedNames,
      weaveTimeoutMs,
      agentWeavePropose,
      getGithubOwnerLookup,
    }: Omit<Shared, 'connectorId'>
  ): ScanRunner =>
  async (progress) => {
    await run(progress);
    if (progress.signal.aborted) {
      return;
    }
    const counts = await runWeave({
      ownership,
      request,
      learnedIn: progress.learnedIn,
      getObservedNames,
      logger,
      timeoutMs: weaveTimeoutMs,
    });
    if (!counts) {
      return;
    }
    const agentCounts = await runAgentWeave({
      ownership,
      request,
      propose: agentWeavePropose,
      learnedIn: progress.learnedIn,
      logger,
      timeoutMs: weaveTimeoutMs,
    });
    const sameAs = counts.same_as_suggested + (agentCounts?.same_as_suggested ?? 0);
    const linked = counts.linked + (agentCounts?.linked ?? 0);
    progress.update({
      linked,
      same_as_suggested: sameAs,
      owners_filled: counts.owners_filled + (agentCounts?.owners_filled ?? 0),
      multi_source: counts.multi_source,
    });
    if (linked > 0 || sameAs > 0) {
      progress.note(
        [
          linked > 0
            ? `Linked ${linked} ${linked === 1 ? 'record' : 'records'} found by more than one source`
            : undefined,
          sameAs > 0
            ? `${sameAs} "Same as?" ${sameAs === 1 ? 'suggestion' : 'suggestions'} to review`
            : undefined,
        ]
          .filter(Boolean)
          .join('; ') + '.'
      );
    }
    if (counts.truncated) {
      progress.note('Only the closest name matches were suggested.');
    }
    // Cheap and local, so before the GitHub lookup: PagerDuty and Rootly may already know the owner.
    const { found: fromRecords } = await suggestOwnersFromRecords({ ownership, request, logger });
    if (fromRecords > 0) {
      progress.note(
        `Owners suggested for ${fromRecords} ${fromRecords === 1 ? 'service' : 'services'} from matching names in other sources.`
      );
    }
    const { found: fromPlaces } = await suggestOwnersByLocation({ ownership, request, logger });
    if (fromPlaces > 0) {
      progress.note(
        `Owners suggested for ${fromPlaces} ${fromPlaces === 1 ? 'service' : 'services'} from the services they run beside.`
      );
    }
    await suggestOwnersAfterWeave({
      ownership,
      request,
      logger,
      progress,
      getGithubOwnerLookup,
    });
  };

/**
 * Last step of a scan: services nobody owns are looked up in GitHub (a repository named for the
 * service, then OWNERS.yaml, catalog-info.yaml or CODEOWNERS) and the owner found is suggested.
 * Bounded, and never fails the scan.
 */
const suggestOwnersAfterWeave = async ({
  ownership,
  request,
  logger,
  progress,
  getGithubOwnerLookup,
}: Pick<Shared, 'ownership' | 'request' | 'logger' | 'getGithubOwnerLookup'> & {
  progress: Parameters<ScanRunner>[0];
}) => {
  if (!getGithubOwnerLookup || progress.signal.aborted) {
    return;
  }
  try {
    const github = await getGithubOwnerLookup();
    if (!github) {
      return;
    }
    let total = 0;
    const { found } = await suggestOwnersFromGithub({
      ownership,
      request,
      github,
      logger,
      signal: progress.signal,
      onProgress: (done, foundSoFar, all) => {
        total = all;
        progress.update({ owners_found: foundSoFar, owners_searched: all });
      },
    });
    if (total > 0) {
      progress.update({ owners_found: found });
      progress.note(`Owners found for ${found} of ${total} services.`);
    }
  } catch (error) {
    logger.warn(
      `Looking for owners after a scan failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

/**
 * The data scan: services, where they run and what they call, from the cluster's own telemetry,
 * read as the person who started it. Then the weave, as after any scan.
 *
 * Pass `observer` for a remote Elasticsearch connector (reporter label). Evidence source stays
 * the elasticsearch brand; connector id/name are stamped separately for Connector filters.
 */
export const dataScanRunner = ({
  esClient,
  search,
  observer,
  evidenceSource,
  connectorId,
  connectorName,
  ...shared
}: Shared & {
  /** The local cluster, as the caller. */
  esClient?: DataScanEsClient;
  /** Or any other way to run the searches: an Elasticsearch connector's remote cluster. */
  search?: DataScanSearch;
  /** Reporter label for remote ES scans; defaults inside scanData for the local scan. */
  observer?: string;
  evidenceSource?: string;
}): ScanRunner =>
  withWeave(
    (progress) =>
      scanData({
        esClient,
        search,
        ownership: scanOwnership(shared.ownership, progress),
        request: shared.request,
        progress,
        logger: shared.logger,
        ...(observer ? { observer } : {}),
        ...(evidenceSource ? { evidenceSource } : {}),
        connectorId,
        ...(connectorName ? { connectorName } : {}),
      }),
    { ...shared, connectorId, connectorName }
  );

/** GitHub: the repositories, as owner-suggested or owner-less services. */
export const githubScanRunner = ({
  callTool,
  options,
  ...shared
}: Shared & {
  callTool: CallGithubTool;
  options?: Omit<GithubScanOptions, 'connectorId'>;
}): ScanRunner =>
  withWeave(
    (progress) =>
      scanGithub({
        callTool,
        ownership: scanOwnership(shared.ownership, progress),
        request: shared.request,
        options: {
          ...options,
          connectorId: shared.connectorId,
          ...(shared.connectorName ? { connectorName: shared.connectorName } : {}),
        },
        progress,
        logger: shared.logger,
      }),
    shared
  );

/** Rootly: teams, services and the most recent incidents as wiki entries. */
export const rootlyScanRunner = ({
  client,
  getWikiStore,
  maxIncidents,
  ...shared
}: Shared & {
  client: RootlyClient;
  getWikiStore: () => WikiPageStore;
  maxIncidents?: number;
}): ScanRunner =>
  withWeave(async (progress) => {
    const summary = await importFromRootly({
      client,
      ownership: scanOwnership(shared.ownership, progress),
      getWikiStore: () => scanWikiStore(getWikiStore(), progress),
      request: shared.request,
      options: {
        connectorId: shared.connectorId,
        ...(shared.connectorName ? { connectorName: shared.connectorName } : {}),
        maxIncidents,
        recentIncidents: true,
        signal: progress.signal,
        onProgress: ({ teams, services, incidents }) =>
          progress.update({ teams, services, incidents }),
      },
      logger: shared.logger,
    });
    progress.update({
      teams: summary.teams_read,
      services: summary.services_read,
      incidents: summary.incidents_found,
      wiki_pages: summary.pages_created + summary.pages_updated + summary.team_pages_updated,
    });
    if (summary.truncated) {
      progress.markTruncated();
      progress.note('Only the most recent incidents were read.');
    }
    if (summary.errors > 0) {
      progress.note(`${summary.errors} entries could not be written.`);
    }
  }, shared);

/** PagerDuty: teams, services, and each team's escalation policy and on-call schedules. */
export const pagerDutyScanRunner = ({
  client,
  getWikiStore,
  ...shared
}: Shared & { client: PagerDutyClient; getWikiStore: () => WikiPageStore }): ScanRunner =>
  withWeave(async (progress) => {
    const summary = await importFromPagerDuty({
      client,
      ownership: scanOwnership(shared.ownership, progress),
      getWikiStore: () => scanWikiStore(getWikiStore(), progress),
      request: shared.request,
      options: {
        connectorId: shared.connectorId,
        ...(shared.connectorName ? { connectorName: shared.connectorName } : {}),
        escalationPolicies: true,
        signal: progress.signal,
        onProgress: ({ teams, services, escalation_policies: policies }) =>
          progress.update({ teams, services, escalation_policies: policies }),
      },
      logger: shared.logger,
    });
    progress.update({
      teams: summary.teams_read,
      services: summary.services_read,
      escalation_policies: summary.escalation_policies,
      wiki_pages:
        summary.team_pages_created +
        summary.team_pages_updated +
        summary.service_pages_created +
        summary.service_pages_updated,
    });
    if (summary.truncated) {
      progress.markTruncated();
      progress.note('Only the services that paged most recently were written up.');
    }
    if (summary.errors > 0) {
      progress.note(`${summary.errors} entries could not be written.`);
    }
  }, shared);
