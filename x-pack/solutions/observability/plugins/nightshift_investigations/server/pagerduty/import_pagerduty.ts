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
import type { ObservationInput } from '../ownership/observe';
import {
  isDeprecated,
  planServicePage,
  planTeamPage,
  planTeams,
  selectServices,
  type ServiceSkip,
} from './map_pagerduty';
import type { PagerDutyClient, PagerDutyOnCall, PagerDutyResource } from './pagerduty_client';

export const DEFAULT_MAX_SERVICES = 150;
export const DEFAULT_MAX_NEW_TEAMS = 40;

export interface PagerDutyImportOptions {
  /** Id of the PagerDuty HTTP connector; it is also what each written page records as its source. */
  connectorId: string;
  /** Display name of that connector, stamped on ownership observations. */
  connectorName?: string;
  maxServices?: number;
  maxNewTeams?: number;
  /** Read and plan everything, write nothing. */
  dryRun?: boolean;
  /**
   * Also record each team's escalation policy and on-call schedules as an observation and as
   * evidence on its page. The first scan of a source turns it on.
   */
  escalationPolicies?: boolean;
  /** Called after each step with what has been found so far. */
  onProgress?: (counts: { teams: number; services: number; escalation_policies: number }) => void;
  /** Stops reading further when set. */
  signal?: AbortSignal;
}

/** Most on-call shifts read in one run; a team page lists at most a few of them. */
const MAX_ONCALL_ROWS = 500;
const MAX_POLICY_EVIDENCE = 4;

export interface PagerDutyImportSummary {
  dry_run: boolean;
  teams_read: number;
  services_read: number;
  services_skipped: Record<Exclude<ServiceSkip, 'lint'>, number>;
  /** Escalation policies read (with `escalationPolicies`). */
  escalation_policies: number;
  /** Teams that gained a policy and on-call schedules. */
  teams_with_oncall: number;
  /** More services were found than the limit, so the rest were left out. */
  truncated: boolean;
  teams_created: number;
  services_linked: number;
  team_pages_created: number;
  team_pages_updated: number;
  service_pages_created: number;
  service_pages_updated: number;
  pages_skipped: number;
  errors: number;
}

interface PolicyEntry {
  policy: PagerDutyResource;
  schedules: Map<string, { name: string; url?: string }>;
}

/**
 * Each team's escalation policy and on-call schedules, as an observation on the team (the policy
 * is what people reach it through) and as links on its page. Only names and links are kept: who
 * is on call this week is not recorded, and it changes faster than a wiki should.
 */
const recordEscalation = async ({
  client,
  ownership,
  store,
  request,
  connectorId,
  connectorName,
  summary,
  logger,
}: {
  client: PagerDutyClient;
  ownership: OwnershipClient;
  store: WikiPageStore;
  request: KibanaRequest;
  connectorId: string;
  connectorName?: string;
  summary: PagerDutyImportSummary;
  logger: Logger;
}) => {
  const connector = {
    connector_id: connectorId,
    ...(connectorName ? { connector_name: connectorName } : {}),
  };
  const policies = await client.list('/escalation_policies', { 'include[]': 'teams' });
  let onCalls: PagerDutyOnCall[] = [];
  try {
    onCalls = await client.onCalls({ limit: MAX_ONCALL_ROWS });
  } catch (error) {
    // The policies are still worth recording; the key may simply not be allowed to read shifts.
    summary.errors += 1;
    logger.warn(`Could not read on-call shifts from PagerDuty: ${describeError(error)}`);
  }
  summary.escalation_policies = policies.length;

  const schedulesByPolicy = new Map<string, PolicyEntry['schedules']>();
  for (const shift of onCalls) {
    if (shift.scheduleName) {
      const schedules = schedulesByPolicy.get(shift.policyId) ?? new Map();
      schedules.set(shift.scheduleName, { name: shift.scheduleName, url: shift.scheduleUrl });
      schedulesByPolicy.set(shift.policyId, schedules);
    }
  }
  const known = knownTeams(await ownership.listTeams(request));
  const byTeam = new Map<string, { name: string; entries: PolicyEntry[] }>();
  for (const policy of policies) {
    if (isDeprecated(policy.name)) {
      continue;
    }
    for (const team of policy.teams ?? []) {
      const found = team.summary ? known.get(teamSlug(team.summary)) : undefined;
      if (!found) {
        continue;
      }
      const entry = byTeam.get(found.slug) ?? { name: found.name, entries: [] };
      entry.entries.push({ policy, schedules: schedulesByPolicy.get(policy.id) ?? new Map() });
      byTeam.set(found.slug, entry);
    }
  }

  const observations: ObservationInput[] = [];
  for (const { name, entries } of byTeam.values()) {
    entries.sort((a, b) => a.policy.name.localeCompare(b.policy.name));
    const [first] = entries;
    const scheduleEntries = [...first.schedules.values()];
    const schedules = scheduleEntries.map(({ name: schedule }) => schedule);
    // Schedule names and page links only, never who is on call.
    const scheduleLinks = scheduleEntries
      .filter(({ url: scheduleUrl }) => scheduleUrl)
      .slice(0, 3)
      .map(({ name: schedule, url: scheduleUrl }) => `schedule ${schedule} ${scheduleUrl}`);
    const url = asHttps(first.policy.html_url);
    observations.push({
      entity: 'team',
      name,
      field: 'pagerduty',
      value: first.policy.name,
      source: 'PagerDuty',
      evidence: [
        `PagerDuty escalation policy: ${first.policy.name}${url ? ` ${url}` : ''}`,
        ...scheduleLinks,
      ]
        .join('; ')
        .slice(0, 500),
      evidence_source: 'pagerduty',
      ...(url ? { url } : {}),
      ...connector,
      summary:
        schedules.length > 0
          ? `On call through ${schedules.slice(0, 3).join(', ')}`
          : 'Escalation policy',
    });
  }
  if (observations.length > 0) {
    await ownership.observeMany(request, observations);
  }
  summary.teams_with_oncall = byTeam.size;

  for (const { name, entries } of byTeam.values()) {
    const evidence = entries.slice(0, MAX_POLICY_EVIDENCE).flatMap(({ policy, schedules }) => [
      {
        label: `PagerDuty escalation policy: ${policy.name}`.slice(0, 200),
        ...(asHttps(policy.html_url) ? { url: asHttps(policy.html_url) } : {}),
      },
      ...[...schedules.values()].slice(0, MAX_POLICY_EVIDENCE).map((schedule) => ({
        label: `PagerDuty on-call schedule: ${schedule.name}`.slice(0, 200),
        ...(schedule.url ? { url: schedule.url } : {}),
      })),
    ]);
    const base = planTeamPage({ name, aliases: [], services: [] });
    if (!base) {
      continue;
    }
    try {
      const outcome = await writeImportedPage({
        store,
        connectorId,
        // Only the escalation links: the page's own team link was written with the teams above.
        page: { ...base, evidence },
      });
      if (outcome === 'created') {
        summary.team_pages_created += 1;
      } else if (outcome === 'updated') {
        summary.team_pages_updated += 1;
      }
    } catch (error) {
      summary.errors += 1;
      logger.warn(`Could not add escalation links to a team page: ${describeError(error)}`);
    }
  }
};

const asHttps = (value: unknown): string | undefined =>
  typeof value === 'string' && value.startsWith('https://') ? value : undefined;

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
    connectorName,
    maxServices = DEFAULT_MAX_SERVICES,
    maxNewTeams = DEFAULT_MAX_NEW_TEAMS,
    dryRun = false,
    escalationPolicies = false,
    onProgress,
    signal,
  } = options;
  const connector = {
    connector_id: connectorId,
    ...(connectorName ? { connector_name: connectorName } : {}),
  };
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
    escalation_policies: 0,
    teams_with_oncall: 0,
    truncated: selected.length > maxServices,
    teams_created: 0,
    services_linked: 0,
    team_pages_created: 0,
    team_pages_updated: 0,
    service_pages_created: 0,
    service_pages_updated: 0,
    pages_skipped: 0,
    errors: 0,
  };

  onProgress?.({ teams: teams.length, services: services.length, escalation_policies: 0 });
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
      ...(plan.url ? { url: plan.url } : {}),
      service_links: plan.service_links,
      status: 'suggested' as const,
      ...connector,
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

  if (escalationPolicies && !signal?.aborted) {
    await recordEscalation({
      client,
      ownership,
      store,
      request,
      connectorId,
      connectorName,
      summary,
      logger,
    });
    onProgress?.({
      teams: teams.length,
      services: services.length,
      escalation_policies: summary.escalation_policies,
    });
  }

  logger.info(
    `PagerDuty import: ${summary.teams_created} teams created, ${summary.services_linked} services linked, ${summary.team_pages_created}+${summary.team_pages_updated} team pages created+updated, ${summary.service_pages_created}+${summary.service_pages_updated} service pages created+updated, ${summary.pages_skipped} skipped, ${summary.errors} errors`
  );
  return summary;
};
