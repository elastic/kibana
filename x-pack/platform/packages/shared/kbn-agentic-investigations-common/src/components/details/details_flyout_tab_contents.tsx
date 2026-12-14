/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { Investigation } from '../../types';
import type { FlyoutGroupedAttachmentsRegistry } from '../grouped_attachments';
import { DetailsBlock } from './detail_block';
import { ImpactSection } from './impact_section';
import { DETAILS_FLYOUT_LABELS } from './translations';
import { OverviewLoadingSection } from './overview_loading_section';
import { WhatsHappenedBlock } from './whats_happened_block';
import { TimeAwareMarkdown } from '../markdown_time/time_aware_markdown';

export interface OverviewTabProps {
  investigation: Investigation;
  attachments: VersionedAttachment[] | undefined;
  groupedAttachments: FlyoutGroupedAttachmentsRegistry;
  /**
   * Rendered under a "Proposed actions" heading when supplied. Omitted entirely otherwise: this
   * package cannot fetch a conversation's proposals itself, so a host that can (see
   * `renderProposedActions` on `registerAgenticInvestigationTemplateUI`) owns both the fetch and
   * what appears while it is empty or loading.
   */
  proposedActionsContent?: React.ReactNode;
  /**
   * Sections a host renders from investigation data this package cannot fetch. Each one renders
   * only when supplied, so an investigation without that data simply lacks the section.
   */
  sections?: OverviewSections;
  /** Shown beside the "Proposed actions" heading; owned by the same host as the content. */
  proposedActionsCount?: React.ReactNode;
  /**
   * Whether the summary is still being written. "What's happened" then shows a skeleton in place of
   * the summary, above the trigger, instead of vanishing.
   */
  isSummaryLoading?: boolean;
  /**
   * Whether a short note and a skeleton stand in for the findings an agent has not written yet
   * (impact, conclusion). Shown above the reasoning, so the hypothesis tree can appear under it.
   */
  showLoadingSection?: boolean;
}

/** Host-rendered overview sections, in the order the tab shows them. */
export interface OverviewSections {
  /** Trigger / subject card. Shown under "What's happened", with no section heading. */
  subjects?: React.ReactNode;
  /**
   * Replaces the impact read from the conversation's `investigation_impact` attachment, for a
   * host that reads fresher impact itself. Absent, the tab renders the attachment.
   */
  impact?: React.ReactNode;
  /** The conclusion, as markdown. */
  conclusion?: string;
  /**
   * How the investigation got there, such as an entry point to its hypotheses. Shown right under
   * the conclusion, in the same place whether or not there is one, so it keeps its state when the
   * conclusion arrives.
   */
  reasoning?: React.ReactNode;
}

export const OverviewTab = memo<OverviewTabProps>(
  ({
    investigation,
    attachments,
    groupedAttachments,
    proposedActionsContent,
    proposedActionsCount,
    sections = {},
    isSummaryLoading = false,
    showLoadingSection = false,
  }) => {
    const { subjects, impact, conclusion, reasoning } = sections;
    // Proposed actions are held back while the overview is still filling in, so an empty list
    // does not read as a finished investigation with nothing to do.
    const showProposedActions =
      Boolean(proposedActionsContent) && !isSummaryLoading && !showLoadingSection;

    return (
      <EuiFlexGroup direction="column" gutterSize="m">
        <EuiFlexItem grow={false}>
          <WhatsHappenedBlock
            summary={investigation.summary}
            attachments={attachments}
            groupedAttachments={groupedAttachments}
            isLoading={isSummaryLoading}
          />
        </EuiFlexItem>

        {subjects && (
          <EuiFlexItem data-test-subj="investigationOverviewSubjects">{subjects}</EuiFlexItem>
        )}

        {impact ? (
          <EuiFlexItem data-test-subj="investigationOverviewImpact">
            <DetailsBlock title={DETAILS_FLYOUT_LABELS.sections.impact}>{impact}</DetailsBlock>
          </EuiFlexItem>
        ) : (
          <ImpactSection attachments={attachments} />
        )}

        {showLoadingSection && (
          <EuiFlexItem grow={false}>
            <OverviewLoadingSection />
          </EuiFlexItem>
        )}

        {conclusion && (
          <EuiFlexItem data-test-subj="investigationOverviewConclusion">
            <DetailsBlock title={DETAILS_FLYOUT_LABELS.sections.conclusion}>
              <TimeAwareMarkdown textSize="s">{conclusion}</TimeAwareMarkdown>
            </DetailsBlock>
          </EuiFlexItem>
        )}

        {/* Its own slot whether or not there is a conclusion, so a conclusion arriving does not
            remount it and drop the state it holds (such as an open hypothesis tree). */}
        {reasoning && (
          <EuiFlexItem grow={false} data-test-subj="investigationOverviewReasoning">
            {reasoning}
          </EuiFlexItem>
        )}

        {showProposedActions && (
          <EuiFlexItem>
            <DetailsBlock
              title={DETAILS_FLYOUT_LABELS.sections.proposedActions}
              titleAppend={proposedActionsCount}
            >
              {proposedActionsContent}
            </DetailsBlock>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  }
);
OverviewTab.displayName = 'OverviewTab';
