/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { queryKeys as platformQueryKeys } from '@kbn/proposals-plugin/public';
import {
  OverviewTab,
  conversationToInvestigation,
  type OverviewSections,
  type OverviewSlotRenderProps,
} from '@kbn/agentic-investigations-common';
import type { ImpactEntityTarget } from '@kbn/agentic-investigations-impact';
import { getInvestigationFailure, type Investigation } from '../../../../../common';
import { HypothesisTreeCard } from '../../../../hypotheses/tree/hypothesis_tree_card';
import { ImpactContent } from '../../../../impact/attachments/impact_view';
import { SubjectList } from '../../../../subjects/attachments/subject_view';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { OptionalContentBoundary } from '../../../shared/optional_content_boundary';
import { getInvestigationDisplayTitle } from '../to_view_model';
import { FailureCallout } from './failure_callout';
import type { InvestigationOverviewCallout, InvestigationRetry } from '../../../../types';

const readMetadataString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined;

/** Sections for the data an investigation has; missing data leaves its section out. */
export const toOverviewSections = (
  investigation: Investigation | undefined,
  fallbackVerdict: string | undefined,
  onOpenEntity?: (entity: ImpactEntityTarget) => void
): OverviewSections => {
  const subjects = investigation?.subjects ?? [];
  const impact = investigation?.impact;
  const hasImpact =
    impact !== undefined &&
    (Boolean(impact.summary?.trim()) ||
      impact.evidence !== undefined ||
      impact.entities.length > 0);
  const hypotheses = investigation?.hypotheses?.hypotheses ?? [];
  const conclusion = readMetadataString(investigation?.metadata.verdict) ?? fallbackVerdict;

  return {
    subjects: subjects.length > 0 ? <SubjectList subjects={subjects} /> : undefined,
    impact: hasImpact ? (
      <ImpactContent
        summary={impact.summary}
        evidence={impact.evidence}
        entities={impact.entities}
        variant="details"
        onOpenEntity={onOpenEntity}
      />
    ) : undefined,
    conclusion,
    reasoning:
      investigation && hypotheses.length > 0 ? (
        <HypothesisTreeCard
          input={{
            id: investigation.id,
            title: getInvestigationDisplayTitle(investigation),
            subjects,
            hypotheses,
            conclusion,
            proposals: investigation.proposals,
            isRunning: investigation.in_progress,
          }}
        />
      ) : undefined,
  };
};

const toProposalsKey = (proposals: Investigation['proposals'] | undefined): string | undefined =>
  proposals
    ?.map(({ id, status }) => `${id}:${status}`)
    .sort()
    .join(',');

/**
 * Refetches the "Proposed actions" list when the polled investigation shows a proposal added or
 * changing status. The list only polls while one of its own rows settles, so without this a
 * proposal an agent creates while the flyout is open never shows up there.
 */
const useRefetchProposalsOnChange = (
  conversationId: string,
  proposals: Investigation['proposals'] | undefined
): void => {
  const queryClient = useQueryClient();
  const proposalsKey = toProposalsKey(proposals);
  const prevProposalsKeyRef = useRef<string | undefined>();

  useEffect(() => {
    const prev = prevProposalsKeyRef.current;
    prevProposalsKeyRef.current = proposalsKey;
    // The list fetches on its own when it mounts, so only a change after the first read counts.
    if (prev === undefined || proposalsKey === undefined || prev === proposalsKey) {
      return;
    }
    // Join a refetch that is already running rather than cancel it: a decision waits for its own
    // refetch to land (see `useProposalDecisionSignal`).
    void queryClient.invalidateQueries(
      { queryKey: platformQueryKeys.proposals.forConversation(conversationId) },
      { cancelRefetch: false }
    );
  }, [conversationId, proposalsKey, queryClient]);
};

/**
 * The investigation template's overview tab: the conversation joined with what the query API
 * knows about it (subjects, impact, hypotheses), read again while an agent works on it. When the
 * read fails (for example without the read privilege) the tab still shows the conversation.
 */
export const InvestigationOverview: React.FC<
  OverviewSlotRenderProps & {
    /** Present when a solution registered an entity flyout. Entity-store ids open it. */
    onOpenEntity?: (entity: ImpactEntityTarget) => void;
    callout?: InvestigationOverviewCallout;
    /** Registered for the investigation's agent; the failure callout offers Retry with it. */
    retry?: InvestigationRetry;
  }
> = ({
  conversation,
  groupedAttachments,
  proposedActionsContent,
  proposedActionsCount,
  onOpenEntity,
  callout: OverviewCallout,
  retry,
}) => {
  const { data } = useInvestigation(conversation.id);
  useRefetchProposalsOnChange(conversation.id, data?.proposals);
  const investigation = useMemo(() => {
    const fromConversation = conversationToInvestigation(conversation);
    const summary = readMetadataString(data?.metadata.summary);
    return summary ? { ...fromConversation, summary } : fromConversation;
  }, [conversation, data?.metadata.summary]);

  const sections = useMemo(
    () =>
      toOverviewSections(data, readMetadataString(conversation.metadata?.verdict), onOpenEntity),
    [data, conversation.metadata?.verdict, onOpenEntity]
  );

  // While an agent works, the overview fills in step by step: first only the trigger is known, so
  // "What's happened" shows a skeleton above it; once the summary is written, a note and a skeleton
  // stand in for the findings still to come, with the hypothesis tree appearing under them. Real
  // findings (impact, conclusion) or a proposal end the loading state, such as when an agent
  // resumes after a proposal is decided. Proposed actions stay hidden until then.
  const { impact, conclusion } = sections;
  const hasSummary = Boolean(investigation.summary?.trim());
  const awaitingFindings =
    (data?.in_progress ?? false) && !impact && !conclusion && (data?.proposals.length ?? 0) === 0;

  // A run that recorded nothing leaves nothing to show but the failure: the trigger belongs to an
  // investigation that never ran. A pending proposal makes the run incomplete, so it stays shown.
  if (data && getInvestigationFailure(data) === 'failed') {
    return <FailureCallout summary={data} investigation={investigation} retry={retry} />;
  }

  return (
    <>
      <FailureCallout summary={data} investigation={investigation} retry={retry} />
      {OverviewCallout && (
        <OptionalContentBoundary key={conversation.id}>
          <OverviewCallout investigationId={conversation.id} />
        </OptionalContentBoundary>
      )}
      <OverviewTab
        investigation={investigation}
        attachments={conversation.attachments}
        groupedAttachments={groupedAttachments}
        proposedActionsContent={proposedActionsContent}
        proposedActionsCount={proposedActionsCount}
        sections={sections}
        isSummaryLoading={awaitingFindings && !hasSummary}
        showLoadingSection={awaitingFindings && hasSummary}
      />
    </>
  );
};
