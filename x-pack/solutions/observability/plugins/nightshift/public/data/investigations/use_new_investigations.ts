/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo } from 'react';
import type { Severity } from '@kbn/nightshift-investigations-plugin/common';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { SEVERITY_OPTIONS } from '@kbn/significant-events-schema';
import { useKibana } from '../../hooks/use_kibana';
import {
  clearRequestedInvestigation,
  markRequestedInvestigationsRunning,
  type RequestedInvestigation,
  useRequestedInvestigations,
} from './requested_investigations_store';
import type { InvestigationSectionState } from './use_investigation_sections';

export interface NewInvestigationsResult {
  /** Finished investigations the user started and has not viewed since. */
  newInvestigationIds: ReadonlySet<string>;
  /** How many of them each severity section lists. */
  newSeverityCounts: Readonly<Record<Severity, number>>;
}

/**
 * Finished, and finished after the request: either the list showed it running since, or it
 * changed after the request (it finished while the homepage was not polling). A follow-up of an
 * already finished investigation is neither until its new run is recorded.
 */
const hasFinishedSinceRequest = (
  { in_progress: inProgress, updated_at: updatedAt }: InvestigationSummary,
  { requestedAt, seenRunning }: RequestedInvestigation
): boolean => !inProgress && (seenRunning === true || Date.parse(updatedAt) > requestedAt);

const isSeverity = (id: string): id is Severity =>
  SEVERITY_OPTIONS.some((severity) => severity === id);

/**
 * Marks the investigations the user started (from this browser) as new once they finish, until
 * the user opens one. Opening it while it still runs does not count: the result is not there yet.
 */
export const useNewInvestigations = ({
  sections,
  selectedInvestigationId,
}: {
  sections: InvestigationSectionState[];
  selectedInvestigationId?: string;
}): NewInvestigationsResult => {
  const basePath = useKibana().services.http.basePath.get();
  const requested = useRequestedInvestigations(basePath);

  const requestedById = useMemo(
    () => new Map(requested.map((entry) => [entry.id, entry])),
    [requested]
  );

  const runningRequestedIds = useMemo(
    () =>
      sections
        .filter(({ id }) => id === 'in-progress')
        .flatMap(({ investigations }) => investigations)
        .filter(({ id, in_progress: inProgress }) => inProgress && requestedById.has(id))
        .map(({ id }) => id),
    [requestedById, sections]
  );

  useEffect(() => {
    if (runningRequestedIds.length > 0) {
      markRequestedInvestigationsRunning(basePath, runningRequestedIds);
    }
  }, [basePath, runningRequestedIds]);

  // Finished requested investigations per open section. Closed ones were dealt with already.
  const finishedBySection = useMemo(
    () =>
      sections
        .filter(({ id }) => id !== 'in-progress' && id !== 'closed')
        .map(({ id, investigations }) => ({
          id,
          investigations: investigations.filter((investigation) => {
            const request = requestedById.get(investigation.id);
            return request != null && hasFinishedSinceRequest(investigation, request);
          }),
        })),
    [requestedById, sections]
  );

  const isSelectedFinished = finishedBySection.some(({ investigations }) =>
    investigations.some(({ id }) => id === selectedInvestigationId)
  );

  // Viewing the finished investigation is what clears it — also when it finishes while open.
  useEffect(() => {
    if (selectedInvestigationId && isSelectedFinished) {
      clearRequestedInvestigation(basePath, selectedInvestigationId);
    }
  }, [basePath, isSelectedFinished, selectedInvestigationId]);

  return useMemo(() => {
    const newInvestigationIds = new Set<string>();
    const newSeverityCounts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const { id: sectionId, investigations } of finishedBySection) {
      for (const { id } of investigations) {
        if (id === selectedInvestigationId) {
          continue;
        }
        newInvestigationIds.add(id);
        if (isSeverity(sectionId)) {
          newSeverityCounts[sectionId] += 1;
        }
      }
    }
    return { newInvestigationIds, newSeverityCounts };
  }, [finishedBySection, selectedInvestigationId]);
};
