/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';

type ServiceMetadata = Pick<
  InvestigationMetadata,
  | 'services'
  | 'causal_services'
  | 'impacted_services'
  | 'services_set_by_person'
  | 'handover_service'
>;

/** The two columns services are split into on Investigations. */
export type InvestigationServiceRole = 'causal' | 'impacted';

const lower = (names: readonly (string | undefined)[] | undefined): string[] => [
  ...new Set(
    (names ?? []).filter((name): name is string => Boolean(name)).map((n) => n.toLowerCase())
  ),
];

/** Services causing the problem: a person's choice or what the findings recorded, else the hand-off's. */
export const getCausalServices = (metadata: ServiceMetadata): string[] => {
  const stored = lower(metadata.causal_services);
  if (stored.length > 0 || metadata.services_set_by_person === true) {
    return stored;
  }
  return lower([metadata.handover_service]);
};

/**
 * Services affected by the problem. Without a recorded list, every service the investigation
 * concerns (the alerted one first); a cause is never also listed as impacted.
 */
export const getImpactedServices = (metadata: ServiceMetadata): string[] => {
  const causal = new Set(getCausalServices(metadata));
  const stored = lower(metadata.impacted_services);
  const impacted =
    stored.length > 0 || metadata.services_set_by_person === true
      ? stored
      : lower(metadata.services);
  return impacted.filter((name) => !causal.has(name));
};

export const getServicesForRole = (
  metadata: ServiceMetadata,
  role: InvestigationServiceRole
): string[] => (role === 'causal' ? getCausalServices(metadata) : getImpactedServices(metadata));
