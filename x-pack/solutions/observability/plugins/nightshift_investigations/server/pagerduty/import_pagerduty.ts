/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { teamSlug } from '../../common/ownership';
import type { OwnershipClient } from '../ownership/ownership_client';
import type { WikiPageStore } from '../wiki/page_store';
import { describeError, knownTeams, writeImportedPage } from '../import_common';
import {
  planServicePage,
  planTeamPage,
  planTeams,
  selectServices,
  type ServiceSkip,
} from './map_pagerduty';
import type { PagerDutyClient } from './pagerduty_client';

export const DEFAULT_MAX_SERVICES = 150;
export const DEFAULT_MAX_NEW_TEAMS = 40;

export interface PagerDutyImportOptions {
  /** Id of the PagerDuty HTTP connector; it is also what each written page records as its source. */
  connectorId: string;
  maxServices?: number;
  maxNewTeams?: number;
  /** Read and plan everything, write nothing. */
  dryRun?: boolean;
}

export interface PagerDutyImportSummary {
  dry_run: boolean;
  teams_read: number;
  services_read: number;
  services_skipped: Record<Exclude<ServiceSkip, 'lint'>, number>;
  teams_created: number;
  services_linked: number;
  team_pages_created: number;
  team_pages_updated: number;
  service_pages_created: number;
  service_pages_updated: number;
  pages_skipped: number;
  errors: number;
}

export const importFromPagerDuty = async ({
  client,
  ownership,
  getWikiStore,
  request,
  options,
  logger,
}: {
  client: PagerDutyClient;
  ownership: OwnershipClient;
  getWikiStore: () => WikiPageStore;
  request: KibanaRequest;
  options: PagerDutyImportOptions;
  logger: Logger;
}): Promise<PagerDutyImportSummary> => {
  const {
    connectorId,
    maxServices = DEFAULT_MAX_SERVICES,
    maxNewTeams = DEFAULT_MAX_NEW_TEAMS,
    dryRun = false,
  } = options;
  const store = getWikiStore();

  const [teams, services] = await Promise.all([
    client.list('/teams'),
    client.list('/services', { 'include[]': 'teams' }),
  ]);
  const { selected, skipped } = selectServices(services);
  const summary: PagerDutyImportSummary = {
    dry_run: dryRun,
    teams_read: teams.length,
    services_read: services.length,
    services_skipped: skipped,
    teams_created: 0,
    services_linked: 0,
    team_pages_created: 0,
    team_pages_updated: 0,
    service_pages_created: 0,
    service_pages_updated: 0,
    pages_skipped: 0,
    errors: 0,
  };

  const before = await ownership.listTeams(request);
  const known = knownTeams(before);
  const { plans } = planTeams({
    teams,
    selected,
    knownTeamSlugs: new Set(known.keys()),
    maxNewTeams,
  });
  const newTeamPlans = plans.filter((plan) => !known.has(teamSlug(plan.name)));
  if (dryRun) {
    summary.teams_created = newTeamPlans.length;
    summary.services_linked = plans.reduce((total, plan) => total + plan.services.length, 0);
    summary.service_pages_created = Math.min(selected.length, maxServices);
    summary.team_pages_created = plans.length;
    return summary;
  }

  // Ownership: teams as suggestions with the services PagerDuty says they own. Nothing is removed
  // or confirmed here, and a service that already has an owner stays where it is.
  const result = await ownership.importTeams(
    request,
    plans.map((plan) => ({
      name: known.get(teamSlug(plan.name))?.name ?? plan.name,
      aliases: plan.aliases,
      services: plan.services,
      source: 'PagerDuty',
      evidence: `PagerDuty team: ${plan.name}${plan.url ? ` ${plan.url}` : ''}`.slice(0, 500),
      status: 'suggested' as const,
    }))
  );
  summary.teams_created = result.teams;
  summary.services_linked = result.services;

  const record = (outcome: 'created' | 'updated' | 'skipped', kind: 'team' | 'service') => {
    if (outcome === 'skipped') {
      summary.pages_skipped += 1;
    } else if (kind === 'team') {
      summary[outcome === 'created' ? 'team_pages_created' : 'team_pages_updated'] += 1;
    } else {
      summary[outcome === 'created' ? 'service_pages_created' : 'service_pages_updated'] += 1;
    }
  };

  for (const plan of plans) {
    const page = planTeamPage(plan);
    if (!page) {
      continue;
    }
    try {
      record(await writeImportedPage({ store, connectorId, page }), 'team');
    } catch (error) {
      summary.errors += 1;
      logger.warn(`Could not write a team page from PagerDuty: ${describeError(error)}`);
    }
  }

  for (const entry of selected.slice(0, maxServices)) {
    const page = planServicePage(entry);
    if (!page) {
      summary.pages_skipped += 1;
      continue;
    }
    try {
      record(await writeImportedPage({ store, connectorId, page }), 'service');
    } catch (error) {
      summary.errors += 1;
      logger.warn(`Could not write a service page from PagerDuty: ${describeError(error)}`);
    }
  }

  logger.info(
    `PagerDuty import: ${summary.teams_created} teams created, ${summary.services_linked} services linked, ${summary.team_pages_created}+${summary.team_pages_updated} team pages created+updated, ${summary.service_pages_created}+${summary.service_pages_updated} service pages created+updated, ${summary.pages_skipped} skipped, ${summary.errors} errors`
  );
  return summary;
};
