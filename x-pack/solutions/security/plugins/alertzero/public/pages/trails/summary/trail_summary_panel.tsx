/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiText } from '@elastic/eui';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { Trail, TrailNode } from '@kbn/alertzero-common';
import { useTrailLinks } from '../graph/use_trail_links';
import { getGraphUnavailableReason } from '../translations';
import { buildTrailExplanation } from './trail_explanation';
import { TrailSummaryGroup } from './trail_summary_group';
import {
  SUMMARY_PANEL_ARIA_LABEL,
  SUMMARY_RUN_FAILED_BODY,
  SUMMARY_RUN_FAILED_NO_GROUPS_BODY,
  SUMMARY_RUN_FAILED_TITLE,
  SUMMARY_RUN_IN_PROGRESS_BODY,
  SUMMARY_RUN_IN_PROGRESS_NO_GROUPS_BODY,
  SUMMARY_RUN_IN_PROGRESS_TITLE,
  SUMMARY_RUN_NO_GROUPS,
  SUMMARY_RUN_OPEN_RULE,
  SUMMARY_RUN_OPEN_RUN,
  SUMMARY_RUN_SKIPPED,
  SUMMARY_RUN_UNAVAILABLE_TITLE,
} from './translations';

interface TrailSummaryPanelProps {
  trail: Trail;
  /** The pinned alert: its group is listed first, in place of the server's focus alert's. */
  pinnedAlertId?: string;
  /**
   * The proposal the trail was opened from. Without a pinned alert its group is listed first and no
   * alert is marked: the alert the trail was found through is only a lookup key.
   */
  openedFromProposalId?: string;
}

/** What the system concluded for each group of alerts of a trail, why, and what is waiting on a person. */
export const TrailSummaryPanel: React.FC<TrailSummaryPanelProps> = ({
  trail,
  pinnedAlertId,
  openedFromProposalId,
}) => {
  const { getNodeHref } = useTrailLinks();
  const explanation = useMemo(
    () =>
      buildTrailExplanation(trail, undefined, { pinnedAlertId, proposalId: openedFromProposalId }),
    [trail, pinnedAlertId, openedFromProposalId]
  );
  const {
    state,
    unavailable,
    ruleName,
    floor,
    autonomy,
    startedAt,
    durationMs,
    earlierAttempts,
    evidence,
    groups,
  } = explanation;
  const hasGroups = groups.length > 0;

  const { nodes } = trail;
  const nodesById = new Map<string, TrailNode>(nodes.map((node) => [node.id, node]));
  const ruleNode = nodes.find(({ type }) => type === 'detection_rule');
  const runNode = nodes.find(({ type }) => type === 'triage_batch');
  const ruleHref = ruleNode ? getNodeHref(ruleNode) : undefined;
  const runHref = runNode ? getNodeHref(runNode) : undefined;
  const run = { autonomy, startedAt, durationMs, earlierAttempts };

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="m"
      role="region"
      aria-label={SUMMARY_PANEL_ARIA_LABEL}
      data-test-subj="trailSummary"
    >
      {state === 'in_progress' ? (
        <EuiFlexItem>
          <KbnInfoCallout
            title={SUMMARY_RUN_IN_PROGRESS_TITLE}
            text={
              <p>
                {hasGroups ? SUMMARY_RUN_IN_PROGRESS_BODY : SUMMARY_RUN_IN_PROGRESS_NO_GROUPS_BODY}
              </p>
            }
            data-test-subj="trailSummaryInProgress"
          />
        </EuiFlexItem>
      ) : null}
      {state === 'failed' ? (
        <EuiFlexItem>
          <KbnDangerCallout
            title={SUMMARY_RUN_FAILED_TITLE}
            text={<p>{hasGroups ? SUMMARY_RUN_FAILED_BODY : SUMMARY_RUN_FAILED_NO_GROUPS_BODY}</p>}
            data-test-subj="trailSummaryFailed"
          />
        </EuiFlexItem>
      ) : null}

      {state === 'unavailable' ? (
        <EuiFlexItem>
          <KbnWarningCallout
            title={SUMMARY_RUN_UNAVAILABLE_TITLE}
            text={
              unavailable ? (
                <p>{getGraphUnavailableReason(unavailable.reason, unavailable.detail)}</p>
              ) : undefined
            }
            data-test-subj="trailSummaryUnavailable"
          />
        </EuiFlexItem>
      ) : null}
      {state === 'skipped' ? (
        <EuiFlexItem>
          <EuiText size="s" color="subdued" data-test-subj="trailSummarySkipped">
            {SUMMARY_RUN_SKIPPED}
          </EuiText>
        </EuiFlexItem>
      ) : null}

      {ruleName || ruleHref || runHref ? (
        <EuiFlexItem>
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
            {ruleName ? (
              <EuiFlexItem grow={false}>
                <EuiText size="s" data-test-subj="trailSummaryRuleName">
                  <strong>{ruleName}</strong>
                </EuiText>
              </EuiFlexItem>
            ) : null}
            {ruleHref ? (
              <EuiFlexItem grow={false}>
                <EuiLink href={ruleHref} target="_blank" data-test-subj="trailSummaryRuleLink">
                  {SUMMARY_RUN_OPEN_RULE}
                </EuiLink>
              </EuiFlexItem>
            ) : null}
            {runHref ? (
              <EuiFlexItem grow={false}>
                <EuiLink href={runHref} target="_blank" data-test-subj="trailSummaryRunLink">
                  {SUMMARY_RUN_OPEN_RUN}
                </EuiLink>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        </EuiFlexItem>
      ) : null}

      {/* The other states say why there are no groups: the run is not completed, so none were built. */}
      {!hasGroups && state === 'ready' ? (
        <EuiFlexItem>
          <EuiText size="s" color="subdued" data-test-subj="trailSummaryNoGroups">
            {SUMMARY_RUN_NO_GROUPS}
          </EuiText>
        </EuiFlexItem>
      ) : null}

      {groups.map((group, index) => (
        <EuiFlexItem key={`${group.groupId}-${index}`}>
          <TrailSummaryGroup
            group={group}
            index={index}
            floor={floor}
            run={run}
            investigationNode={group.investigation && nodesById.get(group.investigation.nodeId)}
            evidence={evidence}
          />
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};
