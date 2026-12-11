/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import type { CreateSLOResponse, FindSLOResponse } from '@kbn/slo-schema';
import {
  buildBurnRateRuleBody,
  buildSlo,
  getSloApplicationTag,
  kqlQuote,
  type SloTemplateInput,
} from '../../../common/slo_templates';
import { toDigitalExperienceSlo, type DigitalExperienceSlo } from './slo_items';

const SLO_API_VERSION = '2023-10-31';
const SLO_PAGE_SIZE = '100';

/** The SLOs written from a template for an application, worst status first. */
export const fetchApplicationSlos = async (
  http: HttpStart,
  serviceName: string,
  signal?: AbortSignal
): Promise<DigitalExperienceSlo[]> => {
  const { results } = await http.get<FindSLOResponse>('/api/observability/slos', {
    version: SLO_API_VERSION,
    signal,
    query: {
      kqlQuery: `slo.tags: ${kqlQuote(getSloApplicationTag(serviceName))}`,
      perPage: SLO_PAGE_SIZE,
      sortBy: 'status',
      sortDirection: 'desc',
    },
  });
  return results.flatMap((slo) => {
    const item = toDigitalExperienceSlo(slo);
    return item ? [item] : [];
  });
};

export interface CreatedSlo {
  id: string;
  name: string;
  /** Whether the burn-rate rule was created; the SLO is whether or not. */
  ruleCreated: boolean;
  /** Why the rule was not created, when it was asked for. */
  ruleError?: string;
}

/**
 * Creates the SLO of a template, and the burn-rate rule on it when asked. Both go through the SLO
 * plugin's and the alerting plugin's own APIs as the user, so their privileges decide. A rule that
 * can't be created leaves the SLO in place, and says so, rather than undoing it.
 */
export const createSlo = async (
  http: HttpStart,
  input: SloTemplateInput,
  { withBurnRateRule }: { withBurnRateRule: boolean }
): Promise<CreatedSlo> => {
  const { slo, tags } = buildSlo(input);
  const { id } = await http.post<CreateSLOResponse>('/api/observability/slos', {
    version: SLO_API_VERSION,
    body: JSON.stringify(slo),
  });
  if (!withBurnRateRule) {
    return { id, name: slo.name, ruleCreated: false };
  }
  try {
    await http.post('/api/alerting/rule', {
      body: JSON.stringify(buildBurnRateRuleBody({ sloId: id, name: slo.name, tags })),
    });
    return { id, name: slo.name, ruleCreated: true };
  } catch (error: unknown) {
    return {
      id,
      name: slo.name,
      ruleCreated: false,
      ruleError: error instanceof Error ? error.message : undefined,
    };
  }
};
