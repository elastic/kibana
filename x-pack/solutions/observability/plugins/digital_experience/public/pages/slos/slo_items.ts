/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SLOWithSummaryResponse } from '@kbn/slo-schema';
import {
  SLO_GROUP_BY_PAGE_FIELD,
  isSloVitalTemplate,
  parseSloApplication,
  parseSloPage,
  parseSloTemplateId,
  type SloTemplateId,
} from '../../../common/slo_templates';

export type SloStatus = 'HEALTHY' | 'DEGRADING' | 'VIOLATED' | 'NO_DATA';

/** The grouping of the SLOs by their entry page, which the session SLOs do. */
const ENTRY_PAGE_GROUPING = 'entry_page';

/** An SLO written from a Digital Experience template, as the chips and flyouts show it. */
export interface DigitalExperienceSlo {
  id: string;
  /** One per page for an SLO grouped by page; `*` for the others. */
  instanceId: string;
  name: string;
  templateId: SloTemplateId;
  serviceName: string;
  /** The page a page SLO covers, or the page of the instance of a grouped one; none for the rest. */
  pageUrl: string | null;
  status: SloStatus;
  /** The share of good events as a ratio, `-1` without data. */
  sliValue: number;
  target: number;
  /** The share of the error budget left, as a ratio; below 0 when it is used up. */
  errorBudgetRemaining: number;
  /** The value a vital must stay at or under, read back from the indicator. */
  threshold: number | null;
}

const STATUSES: readonly SloStatus[] = ['HEALTHY', 'DEGRADING', 'VIOLATED', 'NO_DATA'];

const asStatus = (status: string): SloStatus =>
  STATUSES.find((known) => known === status) ?? 'NO_DATA';

const goodThreshold = (slo: SloSource): number | null => {
  if (slo.indicator.type !== 'sli.kql.custom') {
    return null;
  }
  const { good } = slo.indicator.params;
  const match = typeof good === 'string' ? /<=\s*([0-9]*\.?[0-9]+)/.exec(good) : null;
  return match ? Number(match[1]) : null;
};

const groupedPage = (groupings: Record<string, unknown> | undefined): string | null => {
  const value = groupings?.[SLO_GROUP_BY_PAGE_FIELD] ?? groupings?.[ENTRY_PAGE_GROUPING];
  return typeof value === 'string' && value !== '' && value !== '*' ? value : null;
};

const isGrouped = (groupBy: SloSource['groupBy']): boolean =>
  [groupBy ?? []].flat().some((field) => field !== '' && field !== '*');

type SloSource = Pick<
  SLOWithSummaryResponse,
  | 'id'
  | 'instanceId'
  | 'name'
  | 'tags'
  | 'indicator'
  | 'objective'
  | 'summary'
  | 'groupings'
  | 'groupBy'
  | 'remote'
>;

/**
 * The SLO as a Digital Experience one, or `null` when its tags are not those of a template or it
 * is not an application's: the tags of an SLO somebody edited can lose them.
 */
export const toDigitalExperienceSlo = (slo: SloSource): DigitalExperienceSlo | null => {
  const templateId = parseSloTemplateId(slo.tags);
  const serviceName = parseSloApplication(slo.tags);
  if (templateId === null || serviceName === null) {
    return null;
  }
  // An SLO of another cluster opens details and data of that cluster, which these links don't.
  if (slo.remote) {
    return null;
  }
  const pageUrl = parseSloPage(slo.tags) ?? groupedPage(slo.groupings);
  // A grouped SLO has one instance per page and none before it has seen data; the one `*` left
  // stands for them all, and is not an SLO of the whole application.
  if (pageUrl === null && isGrouped(slo.groupBy)) {
    return null;
  }
  return {
    id: slo.id,
    instanceId: slo.instanceId ?? '*',
    name: slo.name,
    templateId,
    serviceName,
    pageUrl,
    status: asStatus(slo.summary.status),
    sliValue: slo.summary.sliValue,
    target: slo.objective.target,
    errorBudgetRemaining: slo.summary.errorBudget.remaining,
    threshold: isSloVitalTemplate(templateId) ? goodThreshold(slo) : null,
  };
};

const STATUS_SEVERITY: Record<SloStatus, number> = {
  VIOLATED: 3,
  DEGRADING: 2,
  HEALTHY: 1,
  NO_DATA: 0,
};

/** The SLOs worst first, so that a view with room for one shows the one that needs a look. */
export const sortByStatus = (slos: readonly DigitalExperienceSlo[]): DigitalExperienceSlo[] =>
  [...slos].sort(
    (one, other) =>
      STATUS_SEVERITY[other.status] - STATUS_SEVERITY[one.status] ||
      one.name.localeCompare(other.name)
  );

/** The application-wide SLOs: those of no page. */
export const applicationSlos = (slos: readonly DigitalExperienceSlo[]): DigitalExperienceSlo[] =>
  slos.filter(({ pageUrl }) => pageUrl === null);

export const pageSlos = (
  slos: readonly DigitalExperienceSlo[],
  pageUrl: string
): DigitalExperienceSlo[] => slos.filter((slo) => slo.pageUrl === pageUrl);
