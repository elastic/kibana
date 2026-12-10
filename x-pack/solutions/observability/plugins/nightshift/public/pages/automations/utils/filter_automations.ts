/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  isInvestigationQuotaReached,
  type InvestigationQuotaGroup,
  type InvestigationQuotasResponse,
} from '@kbn/nightshift-investigations-plugin/common';
import type { Automation } from '../../../data/automations/use_automations';
import { NO_TEAM_VALUE } from '../../../components/ui/team_filter';
import { getTriggerDisplay } from './trigger_display';

export const statusLabels = {
  enabled: i18n.translate('xpack.nightshift.automations.enabledStatus', {
    defaultMessage: 'Enabled',
  }),
  paused: i18n.translate('xpack.nightshift.automations.pausedStatus', {
    defaultMessage: 'Paused',
  }),
  rateLimited: i18n.translate('xpack.nightshift.automations.rateLimitedStatus', {
    defaultMessage: 'Rate limited',
  }),
};

export const STATUS_ORDER = [statusLabels.enabled, statusLabels.paused, statusLabels.rateLimited];

const youLabel = i18n.translate('xpack.nightshift.automations.youAuthor', {
  defaultMessage: 'You',
});

export interface AutomationFacets {
  statuses: string[];
  tags: string[];
  /** Team slugs. */
  teams: string[];
  author: string;
  triggers: string[];
}

export interface AutomationFilters {
  search: string;
  statuses: string[];
  tags: string[];
  /** Team slugs, or `none` for automations without a team. */
  teams: string[];
  /** Service names: narrows to the automations of the team that owns the service. */
  services: string[];
  authors: string[];
  triggers: string[];
}

export const EMPTY_FILTERS: AutomationFilters = {
  search: '',
  statuses: [],
  tags: [],
  teams: [],
  services: [],
  authors: [],
  triggers: [],
};

export interface FilterOption {
  label: string;
  count: number;
}

export const isAutomationRateLimited = (
  { isEnabled, runtime }: Automation,
  usedToday: number
): boolean =>
  isEnabled && runtime.dailyDispatchLimit !== undefined && usedToday >= runtime.dailyDispatchLimit;

export type AutomationBlockingLimit = Extract<
  InvestigationQuotaGroup,
  'automatic_investigation' | 'total_investigation'
>;

/** The deployment-wide limit that blocks every automation today, if any. */
export const getAutomationBlockingLimit = (
  quotas?: InvestigationQuotasResponse
): AutomationBlockingLimit | undefined =>
  quotas === undefined
    ? undefined
    : (['total_investigation', 'automatic_investigation'] as const).find((group) =>
        isInvestigationQuotaReached({
          enabled: quotas.enabled,
          limit: quotas.limits[group],
          count: quotas.counts[group],
        })
      );

export const getAutomationFacets = (
  automation: Automation,
  { isRateLimited, currentUsername }: { isRateLimited: boolean; currentUsername?: string }
): AutomationFacets => ({
  statuses: [
    automation.isEnabled ? statusLabels.enabled : statusLabels.paused,
    ...(isRateLimited ? [statusLabels.rateLimited] : []),
  ],
  tags: automation.tags ?? [],
  teams: automation.teams ?? [],
  author: automation.author === currentUsername ? youLabel : automation.author,
  triggers: automation.trigger.rows.map((row) => getTriggerDisplay(row).label),
});

export const countFilterValues = (
  valuesPerAutomation: string[][],
  order?: string[]
): FilterOption[] => {
  const counts = new Map<string, number>();
  valuesPerAutomation.forEach((values) =>
    new Set(values).forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1))
  );
  return [...counts]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) =>
      order ? order.indexOf(a.label) - order.indexOf(b.label) : a.label.localeCompare(b.label)
    );
};

const matchesAny = (selected: string[], values: string[]) =>
  selected.length === 0 || values.some((value) => selected.includes(value));

export const hasFilterSelections = ({
  statuses,
  tags,
  teams,
  services,
  authors,
  triggers,
}: AutomationFilters) =>
  Boolean(
    statuses.length ||
    tags.length ||
    teams.length ||
    services.length ||
    authors.length ||
    triggers.length
  );

export const hasActiveFilters = (filters: AutomationFilters) =>
  Boolean(filters.search || hasFilterSelections(filters));

export const isOnlyRateLimitedFilter = ({
  statuses,
  tags,
  teams,
  services,
  authors,
  triggers,
}: AutomationFilters) =>
  statuses.length === 1 &&
  statuses[0] === statusLabels.rateLimited &&
  !tags.length &&
  !teams.length &&
  !services.length &&
  !authors.length &&
  !triggers.length;

export const matchesFilters = (
  automation: Automation,
  facets: AutomationFacets,
  filters: AutomationFilters
): boolean => {
  const query = filters.search.trim().toLowerCase();
  const matchesSearch =
    !query ||
    [automation.name, automation.description ?? '', ...facets.tags].some((value) =>
      value.toLowerCase().includes(query)
    );
  return (
    matchesSearch &&
    matchesAny(filters.statuses, facets.statuses) &&
    matchesAny(filters.tags, facets.tags) &&
    matchesAny(filters.teams, facets.teams.length ? facets.teams : [NO_TEAM_VALUE]) &&
    matchesAny(filters.authors, [facets.author]) &&
    matchesAny(filters.triggers, facets.triggers)
  );
};
