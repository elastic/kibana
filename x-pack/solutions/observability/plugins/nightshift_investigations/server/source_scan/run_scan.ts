/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { OwnershipClient } from '../ownership/ownership_client';
import type { WikiPageStore } from '../wiki/page_store';
import type { CallGithubTool } from '../github/import_github';
import { scanGithub, type GithubScanOptions } from '../github/scan_github';
import { importFromPagerDuty } from '../pagerduty/import_pagerduty';
import type { PagerDutyClient } from '../pagerduty/pagerduty_client';
import { importFromRootly } from '../rootly/import_rootly';
import type { RootlyClient } from '../rootly/rootly_client';
import type { ScanRunner } from './scan_jobs';
import { scanOwnership, scanWikiStore } from './scan_writes';

interface Shared {
  ownership: OwnershipClient;
  request: KibanaRequest;
  connectorId: string;
  logger: Logger;
}

/** GitHub: the repositories, as owner-suggested or owner-less services. */
export const githubScanRunner =
  ({
    callTool,
    options,
    ...shared
  }: Shared & {
    callTool: CallGithubTool;
    options?: Omit<GithubScanOptions, 'connectorId'>;
  }): ScanRunner =>
  (progress) =>
    scanGithub({
      callTool,
      ownership: scanOwnership(shared.ownership, progress),
      request: shared.request,
      options: { ...options, connectorId: shared.connectorId },
      progress,
      logger: shared.logger,
    });

/** Rootly: teams, services and the most recent incidents as wiki entries. */
export const rootlyScanRunner =
  ({
    client,
    getWikiStore,
    maxIncidents,
    ...shared
  }: Shared & {
    client: RootlyClient;
    getWikiStore: () => WikiPageStore;
    maxIncidents?: number;
  }): ScanRunner =>
  async (progress) => {
    const summary = await importFromRootly({
      client,
      ownership: scanOwnership(shared.ownership, progress),
      getWikiStore: () => scanWikiStore(getWikiStore(), progress),
      request: shared.request,
      options: {
        connectorId: shared.connectorId,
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
  };

/** PagerDuty: teams, services, and each team's escalation policy and on-call schedules. */
export const pagerDutyScanRunner =
  ({
    client,
    getWikiStore,
    ...shared
  }: Shared & { client: PagerDutyClient; getWikiStore: () => WikiPageStore }): ScanRunner =>
  async (progress) => {
    const summary = await importFromPagerDuty({
      client,
      ownership: scanOwnership(shared.ownership, progress),
      getWikiStore: () => scanWikiStore(getWikiStore(), progress),
      request: shared.request,
      options: {
        connectorId: shared.connectorId,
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
  };
