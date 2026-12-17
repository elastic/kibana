/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiText,
  EuiTextColor,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { TrailNode } from '@kbn/alertzero-common';
import { AlertRow } from '../graph/trail_alert_rows';
import { shortenAlertId } from '../graph/trail_view_model';
import { useTrailLinks } from '../graph/use_trail_links';
import {
  EM_DASH,
  GRAPH_DECISION_TEXT,
  GRAPH_VERDICT_LABELS,
  getGraphAlertCountLabel,
  getGraphDurationLabel,
  getGraphUnavailableReason,
  labelOrRaw,
} from '../translations';
import { getVerdictBadgeColor } from '../trail_shared';
import { EvidenceFacts } from './evidence_facts';
import { EVIDENCE_TITLE } from './evidence_translations';
import { InvestigationFacts } from './investigation_facts';
import { INVESTIGATION_RECORDED_TITLE } from './investigation_translations';
import { isNotRecordedReason } from './trail_explanation';
import { useFormatDateTime } from './use_format_date_time';
import type { ExplanationEvidence, ExplanationGroup, TrailExplanation } from './trail_explanation';
import {
  SUMMARY_DETAILS_ALERTS_TITLE,
  SUMMARY_DETAILS_BUTTON,
  SUMMARY_DETAILS_LABELS,
  SUMMARY_DETAILS_NOT_RECORDED_TITLE,
  SUMMARY_DETAILS_UNAVAILABLE_TITLE,
  SUMMARY_GROUP_CONFIDENCES_DIFFER,
  SUMMARY_GROUP_FOCUS_BADGE,
  SUMMARY_GROUP_FOCUS_BADGE_TOOLTIP,
  SUMMARY_GROUP_OPEN_INVESTIGATION,
  SUMMARY_GROUP_RATIONALE_SHOW_LESS,
  SUMMARY_GROUP_RATIONALE_SHOW_MORE,
  SUMMARY_GROUP_UNAVAILABLE_NOTICE,
  SUMMARY_GROUP_VIEW_ALERTS,
  SUMMARY_GROUP_WHY_TITLE,
  SUMMARY_MEANING_ACTION_COMPLETED,
  SUMMARY_MEANING_TEXT,
  SUMMARY_MEANING_UNAVAILABLE,
  SUMMARY_PROPOSAL_ACTION,
  getSummaryConfidenceRange,
  getSummaryGroupRationaleLabel,
  getSummaryHeadlineAgainstFloor,
  getSummaryMeaningAwaitingDecision,
  getSummaryMeaningAwaitingExpired,
  getSummaryMeaningBelowFloor,
  getSummaryMeaningUnavailable,
  getSummaryProposalCategory,
  getSummaryProposalCovers,
} from './translations';

/** What the run recorded about itself; the group shows it in its Details. */
export type TrailSummaryRunDetails = Pick<
  TrailExplanation,
  'autonomy' | 'startedAt' | 'durationMs' | 'earlierAttempts'
>;

interface TrailSummaryGroupProps {
  group: ExplanationGroup;
  index: number;
  /** The confidence floor of the run, shown in Details next to the alerts' confidences. */
  floor?: number;
  run?: TrailSummaryRunDetails;
  /** The node behind `group.investigation`, for its link. */
  investigationNode?: TrailNode;
  /** What the run recorded of the evidence the classifier was given; unset when the trail has none. */
  evidence?: ExplanationEvidence;
}

/** A rationale longer than this can be expanded; a shorter one is always shown whole. */
const RATIONALE_COLLAPSE_LENGTH = 120;

/** A confidence or a floor with two decimals, so a floor of one half reads `0.50`. */
const formatScore = (value: number): string => value.toFixed(2);

const getHeadline = ({
  verdict,
  confidenceMin,
  confidenceMax,
  floor,
}: ExplanationGroup): string => {
  const verdictLabel = labelOrRaw(GRAPH_VERDICT_LABELS, verdict);
  // A confidence is only ever shown against the floor the group was compared to.
  if (floor === undefined || confidenceMin === undefined || confidenceMax === undefined) {
    return verdictLabel;
  }
  const [min, max] = [formatScore(confidenceMin), formatScore(confidenceMax)];
  const comparison = confidenceMin < floor ? 'below' : confidenceMin === floor ? 'equal' : 'above';
  return getSummaryHeadlineAgainstFloor(
    verdictLabel,
    min === max ? min : getSummaryConfidenceRange(min, max),
    formatScore(floor),
    comparison
  );
};

/** A count grouped by the locale, like `1,234`. */
const formatCount = (value: number): string =>
  new Intl.NumberFormat(i18n.getLocale()).format(value);

const getMeaningText = (
  { meaning, confidenceMin, floor, proposal }: ExplanationGroup,
  formatDateTime: (value: string) => string
): string => {
  const { kind, expiresAt, reason, detail } = meaning;
  switch (kind) {
    case 'awaiting_decision':
      return getSummaryMeaningAwaitingDecision(expiresAt ? formatDateTime(expiresAt) : undefined);
    case 'awaiting_expired':
      return getSummaryMeaningAwaitingExpired(expiresAt ? formatDateTime(expiresAt) : undefined);
    case 'below_floor':
      return confidenceMin !== undefined && floor !== undefined
        ? getSummaryMeaningBelowFloor(formatScore(confidenceMin), formatScore(floor))
        : getSummaryMeaningBelowFloor();
    case 'unavailable':
      return reason
        ? getSummaryMeaningUnavailable(getGraphUnavailableReason(reason, detail))
        : SUMMARY_MEANING_UNAVAILABLE;
    case 'closed_as_false_positive':
      // The close is only worded when the proposal records the close action: another action id is not named.
      return proposal?.action === 'unknown'
        ? SUMMARY_MEANING_ACTION_COMPLETED
        : labelOrRaw(SUMMARY_MEANING_TEXT, kind);
    default:
      // A kind this UI does not know (a newer server, or a raw proposal status) is shown as it is.
      return labelOrRaw(SUMMARY_MEANING_TEXT, kind);
  }
};

const DetailRow: React.FC<{ testSubj: string; label: string; children: React.ReactNode }> = ({
  testSubj,
  label,
  children,
}) => (
  <EuiFlexGroup gutterSize="s" responsive={false} wrap data-test-subj={testSubj}>
    <EuiFlexItem grow={false}>
      <EuiText size="xs">
        <strong>{label}</strong>
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="xs">{children}</EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const Why: React.FC<{ group: ExplanationGroup; index: number }> = ({
  group: { reasons, rationale, rationaleAlertId, alertCount, alerts },
  index,
}) => {
  const rationaleId = useGeneratedHtmlId({ prefix: 'trailSummaryRationale' });
  const [isExpanded, setIsExpanded] = useState(false);
  // The contributing factors speak for the group, the rationale for one alert: say which.
  const rationaleLabel =
    rationaleAlertId !== undefined && Math.max(alertCount, alerts.length) > 1
      ? getSummaryGroupRationaleLabel(shortenAlertId(rationaleAlertId))
      : undefined;
  const canExpand = rationale !== undefined && rationale.length > RATIONALE_COLLAPSE_LENGTH;

  return (
    <EuiText size="s" data-test-subj={`trailSummaryWhy-${index}`}>
      <strong>{SUMMARY_GROUP_WHY_TITLE}</strong>
      {reasons.length > 0 ? (
        <ul data-test-subj={`trailSummaryReasons-${index}`}>
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}
      {rationale ? (
        <>
          {rationaleLabel ? (
            <p data-test-subj={`trailSummaryRationaleLabel-${index}`}>
              <EuiTextColor color="subdued">{rationaleLabel}</EuiTextColor>
            </p>
          ) : null}
          <p
            id={rationaleId}
            data-test-subj={`trailSummaryRationale-${index}`}
            css={
              canExpand && !isExpanded
                ? css`
                    display: -webkit-box;
                    -webkit-box-orient: vertical;
                    -webkit-line-clamp: 1;
                    overflow: hidden;
                  `
                : undefined
            }
          >
            {rationale}
          </p>
          {canExpand ? (
            <EuiButtonEmpty
              size="xs"
              flush="left"
              data-test-subj={`trailSummaryRationaleToggle-${index}`}
              aria-expanded={isExpanded}
              aria-controls={rationaleId}
              onClick={() => setIsExpanded((expanded) => !expanded)}
            >
              {isExpanded ? SUMMARY_GROUP_RATIONALE_SHOW_LESS : SUMMARY_GROUP_RATIONALE_SHOW_MORE}
            </EuiButtonEmpty>
          ) : null}
        </>
      ) : null}
    </EuiText>
  );
};

/**
 * What the classifier was given, collapsed. Its facts mount on the first opening. Evidence that is
 * not there says so in one line: a never-recorded run neutrally, any other reason as a failed read.
 */
const EvidenceConsidered: React.FC<{
  evidence: ExplanationEvidence;
  alertIds: string[];
  index: number;
  getAlertHref: (alertId: string) => string | undefined;
}> = ({ evidence, alertIds, index, getAlertHref }) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'trailSummaryEvidence' });
  const [hasOpened, setHasOpened] = useState(false);
  const { status, details, reason = 'unknown', detail } = evidence;

  if (status !== 'ok' || !details) {
    return (
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        responsive={false}
        data-test-subj={`trailSummaryEvidenceUnavailable-${index}`}
      >
        {isNotRecordedReason(reason) ? null : (
          <EuiFlexItem grow={false}>
            <EuiIcon
              type="warning"
              color="warning"
              size="s"
              aria-hidden="true"
              data-test-subj={`trailSummaryEvidenceWarning-${index}`}
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem>
          <EuiText size="s" color="subdued">
            <strong>{EVIDENCE_TITLE}</strong> {getGraphUnavailableReason(reason, detail)}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  return (
    <EuiAccordion
      id={accordionId}
      buttonContent={EVIDENCE_TITLE}
      initialIsOpen={false}
      onToggle={(isOpen) => {
        if (isOpen) setHasOpened(true);
      }}
      paddingSize="s"
      data-test-subj={`trailSummaryEvidence-${index}`}
    >
      {hasOpened ? (
        <EvidenceFacts details={details} alertIds={alertIds} getAlertHref={getAlertHref} />
      ) : null}
    </EuiAccordion>
  );
};

type InvestigationNode = Extract<TrailNode, { type: 'investigation' }>;

/**
 * What the Investigation of the group recorded, collapsed. Its facts mount on the first opening. When the
 * only thing to say is why the details could not be read, that one line stands on its own (a warning for
 * a failed read, a neutral line for details that were not loaded): a failure is not hidden in a closed
 * accordion. There is no block for an investigation that recorded nothing.
 */
const InvestigationRecorded: React.FC<{
  record: NonNullable<ExplanationGroup['investigation']>;
  node: InvestigationNode;
  chatHref?: string;
  index: number;
}> = ({
  record: { summary, entityCount, eventCount, detailsUnavailableReason },
  node,
  chatHref,
  index,
}) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'trailSummaryInvestigation' });
  const [hasOpened, setHasOpened] = useState(false);
  const hasFacts = Boolean(summary) || (entityCount ?? 0) > 0 || (eventCount ?? 0) > 0;

  if (!hasFacts) {
    return detailsUnavailableReason ? (
      <div data-test-subj={`trailSummaryInvestigationUnavailable-${index}`}>
        <EuiText size="s">
          <strong>{INVESTIGATION_RECORDED_TITLE}</strong>
        </EuiText>
        <InvestigationFacts details={node.details} />
      </div>
    ) : null;
  }

  return (
    <EuiAccordion
      id={accordionId}
      buttonContent={INVESTIGATION_RECORDED_TITLE}
      initialIsOpen={false}
      onToggle={(isOpen) => {
        if (isOpen) setHasOpened(true);
      }}
      paddingSize="s"
      data-test-subj={`trailSummaryInvestigationRecorded-${index}`}
    >
      {hasOpened ? <InvestigationFacts details={node.details} chatHref={chatHref} /> : null}
    </EuiAccordion>
  );
};

/** One block of the Summary: what the system concluded for a group of alerts, why, and what is next. */
export const TrailSummaryGroup: React.FC<TrailSummaryGroupProps> = ({
  group,
  index,
  floor,
  run,
  investigationNode,
  evidence,
}) => {
  const { euiTheme } = useEuiTheme();
  const detailsId = useGeneratedHtmlId({ prefix: 'trailSummaryDetails' });
  const { getNodeHref, getAlertsHref } = useTrailLinks();
  const formatDateTime = useFormatDateTime();
  // The alert rows mount on the first opening: a run with hundreds of alerts pays nothing until asked.
  const [hasOpenedDetails, setHasOpenedDetails] = useState(false);
  const {
    isFocus,
    verdict,
    alertCount,
    alerts,
    confidencesDiffer,
    meaning,
    mode,
    proposal,
    unavailable,
    notRecorded,
  } = group;

  const alertsHref = getAlertsHref(alerts.map(({ id }) => id));
  const investigationHref = investigationNode ? getNodeHref(investigationNode) : undefined;
  // The block reads the node of an investigation that could be read; an unavailable one has nothing recorded.
  const recordedNode =
    investigationNode?.type === 'investigation' && investigationNode.status !== 'unavailable'
      ? investigationNode
      : undefined;
  // The floor of the run, or else the one the group was compared to; a confidence is only shown next to one.
  const shownFloor = floor ?? group.floor;
  // The mint/join line belongs to a decision that is still awaited; a decided group has moved on.
  const isAwaitingDecision =
    meaning.kind === 'awaiting_decision' || meaning.kind === 'awaiting_expired';
  const hasWhy = group.reasons.length > 0 || Boolean(group.rationale);
  // When the result is unavailable, its line already names the proposal's reason: the notice is for the other hops.
  const hasUnreadableNotice = unavailable.some(
    ({ hop }) => !(meaning.kind === 'unavailable' && hop === 'proposal')
  );

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={`trailSummaryGroup-${index}`}>
      <EuiFlexGroup direction="column" gutterSize="s">
        <EuiFlexItem>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            {isFocus ? (
              <EuiFlexItem grow={false}>
                <EuiToolTip content={SUMMARY_GROUP_FOCUS_BADGE_TOOLTIP}>
                  <EuiBadge
                    color="primary"
                    tabIndex={0}
                    data-test-subj={`trailSummaryFocus-${index}`}
                  >
                    {SUMMARY_GROUP_FOCUS_BADGE}
                  </EuiBadge>
                </EuiToolTip>
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <EuiBadge color={getVerdictBadgeColor(verdict)}>
                {labelOrRaw(GRAPH_VERDICT_LABELS, verdict)}
              </EuiBadge>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {getGraphAlertCountLabel(alertCount)}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>

        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3 data-test-subj={`trailSummaryHeadline-${index}`}>{getHeadline(group)}</h3>
          </EuiTitle>
        </EuiFlexItem>

        <EuiFlexItem>
          {/* One text block, so every line sits on the same paragraph rhythm. */}
          <EuiText size="s">
            <p data-test-subj={`trailSummaryMeaning-${index}`}>
              {getMeaningText(group, formatDateTime)}
            </p>
            {mode && proposal && isAwaitingDecision ? (
              <p data-test-subj={`trailSummaryMode-${index}`}>
                {mode === 'mint' ? GRAPH_DECISION_TEXT.mint : GRAPH_DECISION_TEXT.join}
              </p>
            ) : null}
            {proposal ? (
              <EuiTextColor
                color="subdued"
                component="div"
                data-test-subj={`trailSummaryProposal-${index}`}
              >
                {proposal.category ? <p>{getSummaryProposalCategory(proposal.category)}</p> : null}
                {proposal.alertCount > 0 ? (
                  <p>{getSummaryProposalCovers(proposal.alertCount)}</p>
                ) : null}
                <p>{SUMMARY_PROPOSAL_ACTION[proposal.action]}</p>
              </EuiTextColor>
            ) : null}
          </EuiText>
        </EuiFlexItem>

        {hasUnreadableNotice ? (
          <EuiFlexItem>
            <EuiFlexGroup
              gutterSize="xs"
              alignItems="center"
              responsive={false}
              data-test-subj={`trailSummaryUnavailableNotice-${index}`}
            >
              <EuiFlexItem grow={false}>
                <EuiIcon type="warning" color="warning" size="s" aria-hidden="true" />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="s" color="subdued">
                  {SUMMARY_GROUP_UNAVAILABLE_NOTICE}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        ) : null}

        {confidencesDiffer ? (
          <EuiFlexItem>
            <EuiText
              size="s"
              color="subdued"
              data-test-subj={`trailSummaryConfidencesDiffer-${index}`}
            >
              {SUMMARY_GROUP_CONFIDENCES_DIFFER}
            </EuiText>
          </EuiFlexItem>
        ) : null}

        {hasWhy || evidence ? (
          <EuiFlexItem>
            <EuiFlexGroup
              direction="column"
              gutterSize="s"
              responsive={false}
              data-test-subj={`trailSummaryWhyArea-${index}`}
            >
              {hasWhy ? (
                <EuiFlexItem>
                  <Why group={group} index={index} />
                </EuiFlexItem>
              ) : null}
              {evidence ? (
                <EuiFlexItem>
                  <EvidenceConsidered
                    evidence={evidence}
                    alertIds={group.evidenceAlertIds}
                    index={index}
                    getAlertHref={(alertId) => getAlertsHref([alertId])}
                  />
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </EuiFlexItem>
        ) : null}

        {alertsHref || investigationHref ? (
          <EuiFlexItem>
            <EuiFlexGroup gutterSize="m" responsive={false} wrap>
              {alertsHref ? (
                <EuiFlexItem grow={false}>
                  <EuiLink
                    href={alertsHref}
                    target="_blank"
                    data-test-subj={`trailSummaryAlertsLink-${index}`}
                  >
                    {SUMMARY_GROUP_VIEW_ALERTS}
                  </EuiLink>
                </EuiFlexItem>
              ) : null}
              {investigationHref ? (
                <EuiFlexItem grow={false}>
                  <EuiLink
                    href={investigationHref}
                    target="_blank"
                    data-test-subj={`trailSummaryInvestigationLink-${index}`}
                  >
                    {SUMMARY_GROUP_OPEN_INVESTIGATION}
                  </EuiLink>
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </EuiFlexItem>
        ) : null}

        {group.investigation && recordedNode ? (
          <EuiFlexItem>
            <InvestigationRecorded
              record={group.investigation}
              node={recordedNode}
              chatHref={investigationHref}
              index={index}
            />
          </EuiFlexItem>
        ) : null}

        <EuiFlexItem>
          <EuiAccordion
            id={detailsId}
            buttonContent={SUMMARY_DETAILS_BUTTON}
            initialIsOpen={false}
            onToggle={(isOpen) => {
              if (isOpen) setHasOpenedDetails(true);
            }}
            paddingSize="s"
            data-test-subj={`trailSummaryDetails-${index}`}
          >
            <EuiFlexGroup direction="column" gutterSize="xs">
              <DetailRow
                testSubj={`trailSummaryDetail-${index}-floor`}
                label={SUMMARY_DETAILS_LABELS.floor}
              >
                {shownFloor !== undefined ? formatScore(shownFloor) : EM_DASH}
              </DetailRow>
              <DetailRow
                testSubj={`trailSummaryDetail-${index}-autonomy`}
                label={SUMMARY_DETAILS_LABELS.autonomy}
              >
                {run?.autonomy ?? EM_DASH}
              </DetailRow>
              <DetailRow
                testSubj={`trailSummaryDetail-${index}-started`}
                label={SUMMARY_DETAILS_LABELS.started}
              >
                {run?.startedAt ? formatDateTime(run.startedAt) : EM_DASH}
              </DetailRow>
              <DetailRow
                testSubj={`trailSummaryDetail-${index}-duration`}
                label={SUMMARY_DETAILS_LABELS.duration}
              >
                {run?.durationMs !== undefined ? getGraphDurationLabel(run.durationMs) : EM_DASH}
              </DetailRow>
              <DetailRow
                testSubj={`trailSummaryDetail-${index}-earlierAttempts`}
                label={SUMMARY_DETAILS_LABELS.earlierAttempts}
              >
                {run?.earlierAttempts !== undefined ? formatCount(run.earlierAttempts) : EM_DASH}
              </DetailRow>

              {unavailable.length > 0 ? (
                <EuiText size="xs" data-test-subj={`trailSummaryUnavailable-${index}`}>
                  <strong>{SUMMARY_DETAILS_UNAVAILABLE_TITLE}</strong>
                  <ul>
                    {unavailable.map(({ nodeId, reason, detail }) => (
                      <li key={nodeId}>{getGraphUnavailableReason(reason, detail)}</li>
                    ))}
                  </ul>
                </EuiText>
              ) : null}

              {notRecorded.length > 0 ? (
                <EuiText size="xs" data-test-subj={`trailSummaryNotRecorded-${index}`}>
                  <strong>{SUMMARY_DETAILS_NOT_RECORDED_TITLE}</strong>
                  <ul>
                    {notRecorded.map(({ nodeId, reason, detail }) => (
                      <li key={nodeId}>{getGraphUnavailableReason(reason, detail)}</li>
                    ))}
                  </ul>
                </EuiText>
              ) : null}

              {hasOpenedDetails && alerts.length > 0 ? (
                <div>
                  <EuiText size="xs">
                    <strong>{SUMMARY_DETAILS_ALERTS_TITLE}</strong>
                  </EuiText>
                  <div
                    css={css`
                      max-height: ${euiTheme.base * 16}px;
                      overflow-y: auto;
                    `}
                  >
                    {alerts.map((alert) => (
                      <AlertRow
                        key={alert.id}
                        alert={
                          shownFloor !== undefined ? alert : { ...alert, confidence: undefined }
                        }
                        href={getAlertsHref([alert.id])}
                        testSubjPrefix="trailSummaryAlert"
                        fullId
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </EuiFlexGroup>
          </EuiAccordion>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
