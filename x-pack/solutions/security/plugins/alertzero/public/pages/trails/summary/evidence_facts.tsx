/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import type { TrailEvidenceAlert, TrailNode } from '@kbn/alertzero-common';
import { GRAPH_SEVERITY_LABELS, getGraphOpenAlertLabel, labelOrRaw } from '../translations';
import {
  EVIDENCE_COPIED_LABEL,
  EVIDENCE_COPY_ALERT_ID_LABEL,
  EVIDENCE_FIELD_LABELS,
  EVIDENCE_LABELS,
  getEvidenceCloseHistoryLabel,
  getEvidenceCountsLine,
  getEvidenceEntityLabel,
  getEvidenceRelatedCountLabel,
  getEvidenceTopSourceLabel,
  getEvidenceTruncatedLabel,
} from './evidence_translations';

type EvidenceDetails = Extract<TrailNode, { type: 'evidence' }>['details'];

interface EvidenceFactsProps {
  details: EvidenceDetails;
  /** Shows the alerts of these ids only; every alert of the node when unset. */
  alertIds?: string[];
  /**
   * The link of an alert id, built by the caller with the application's URL helpers; an id is plain text
   * when this is unset or gives none.
   */
  getAlertHref?: (alertId: string) => string | undefined;
}

// Everything below is text from the server, and some of it comes from alerts: it is only ever rendered
// as text nodes (never markdown, HTML or a link), and a value of another shape is read as absent.

const isCount = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isText = (value: string | undefined): value is string =>
  typeof value === 'string' && value !== '';

const asList = <T,>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);

/** An entity as its name, else its id, with its type when it has one; absent when it has neither. */
const getEntityLine = (
  entity: { id: string; name?: string; type?: string } | null
): string | undefined => {
  const label = isText(entity?.name) ? entity?.name : entity?.id;
  if (!isText(label)) return undefined;
  return isText(entity?.type) ? getEvidenceEntityLabel(label, entity?.type) : label;
};

const FactList: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { euiTheme } = useEuiTheme();

  return (
    <dl
      css={css`
        display: grid;
        grid-template-columns: minmax(0, max-content) minmax(0, 1fr);
        align-items: baseline;
        gap: ${euiTheme.size.xs} ${euiTheme.size.m};
        margin: 0;

        /* EuiText sets a title style on a dt and a top margin on a dt that follows a dd: both would push
           the label below its value in this grid. */
        dt,
        dd + dt {
          margin: 0;
          padding: 0;
          font-size: inherit;
          line-height: inherit;
          font-weight: ${euiTheme.font.weight.regular};
          color: ${euiTheme.colors.textSubdued};
        }

        dd {
          margin: 0;
          overflow-wrap: anywhere;
        }
      `}
    >
      {children}
    </dl>
  );
};

const FactRow: React.FC<{ testSubj: string; label: string; children: React.ReactNode }> = ({
  testSubj,
  label,
  children,
}) => (
  <>
    <dt>{label}</dt>
    <dd data-test-subj={testSubj}>{children}</dd>
  </>
);

/**
 * An alert id on one line cut with an ellipsis, as a link to the alert when it has a `href`, with a
 * copy button. `testSubjPrefix` names its parts (`<prefix>AlertHeader|AlertId|AlertCopy-<id>`).
 */
export const AlertId: React.FC<{
  alertId: string;
  href?: string;
  testSubjPrefix?: string;
}> = ({ alertId, href, testSubjPrefix = 'evidenceFacts' }) => {
  const { euiTheme } = useEuiTheme();
  // One line cut with an ellipsis: the whole id stays in the text, the title and the link's name.
  const idCss = css`
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: ${euiTheme.font.weight.bold};
  `;

  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      wrap={false}
      data-test-subj={`${testSubjPrefix}AlertHeader-${alertId}`}
    >
      <EuiFlexItem
        css={css`
          min-width: 0;
        `}
      >
        {href ? (
          <EuiLink
            href={href}
            target="_blank"
            // No external icon: it would sit after the id and be cut off with it.
            external={false}
            title={alertId}
            aria-label={getGraphOpenAlertLabel(alertId)}
            data-test-subj={`${testSubjPrefix}AlertId-${alertId}`}
            css={idCss}
          >
            {alertId}
          </EuiLink>
        ) : (
          <span title={alertId} data-test-subj={`${testSubjPrefix}AlertId-${alertId}`} css={idCss}>
            {alertId}
          </span>
        )}
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiCopy
          textToCopy={alertId}
          beforeMessage={EVIDENCE_COPY_ALERT_ID_LABEL}
          afterMessage={EVIDENCE_COPIED_LABEL}
        >
          {(copy) => (
            <EuiButtonIcon
              iconType="copy"
              size="xs"
              color="text"
              aria-label={EVIDENCE_COPY_ALERT_ID_LABEL}
              onClick={copy}
              data-test-subj={`${testSubjPrefix}AlertCopy-${alertId}`}
            />
          )}
        </EuiCopy>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

const AlertEvidence: React.FC<{ alert: TrailEvidenceAlert; href?: string }> = ({
  alert: { alertId, fields, relatedCount, relatedSummary },
  href,
}) => {
  const { euiTheme } = useEuiTheme();
  const shownFields = asList(fields).filter(
    ({ key, value }) => isText(key) && typeof value === 'string' && value !== ''
  );

  return (
    <div
      data-test-subj={`evidenceFactsAlert-${alertId}`}
      css={css`
        padding: ${euiTheme.size.s} 0;
        border-top: ${euiTheme.border.thin};
        overflow-wrap: anywhere;
      `}
    >
      <AlertId alertId={alertId} href={href} />
      {shownFields.length > 0 ? (
        <FactList>
          {shownFields.map(({ key, value }) => (
            <FactRow
              key={key}
              testSubj={`evidenceFactsAlertField-${alertId}-${key}`}
              label={labelOrRaw(EVIDENCE_FIELD_LABELS, key)}
            >
              {value}
            </FactRow>
          ))}
        </FactList>
      ) : null}
      {isCount(relatedCount) ? (
        <p data-test-subj={`evidenceFactsRelated-${alertId}`}>
          {getEvidenceRelatedCountLabel(relatedCount)}
        </p>
      ) : null}
      {isText(relatedSummary) ? (
        <p data-test-subj={`evidenceFactsRelatedSummary-${alertId}`}>{relatedSummary}</p>
      ) : null}
    </div>
  );
};

/**
 * The facts the classifier was given, as plain text: the rule, how common the alerts are, the noise
 * around them, the close history and, per alert, its curated fields. A piece the node does not
 * have renders nothing. It reads the node only, so the Summary and the graph panel share it.
 */
export const EvidenceFacts: React.FC<EvidenceFactsProps> = ({
  details,
  alertIds,
  getAlertHref,
}) => {
  const { euiTheme } = useEuiTheme();
  const { rule, prevalence, noise, closeHistory, truncated, alertCount } = details;

  const ruleName = isText(rule?.name) ? rule?.name : undefined;
  const severity = isText(rule?.severity) ? rule?.severity : undefined;
  const ruleType = isText(rule?.type) ? rule?.type : undefined;
  const prevalenceLine = getEvidenceCountsLine(prevalence);
  const topSources = asList(prevalence?.topSources).filter(
    ({ name, alerts }) => isText(name) && isCount(alerts)
  );
  const noiseLine = getEvidenceCountsLine(noise);
  const closeHistoryLine =
    closeHistory && isCount(closeHistory.totalClosed) && isCount(closeHistory.falsePositives)
      ? getEvidenceCloseHistoryLabel(closeHistory.totalClosed, closeHistory.falsePositives)
      : undefined;
  const closeReasons = asList(closeHistory?.reasons).filter(isText);
  const entities = asList(details.entities)
    .map(getEntityLine)
    .filter((line): line is string => line !== undefined);

  const allAlerts = asList(details.alerts);
  const picked = alertIds === undefined ? undefined : new Set(alertIds);
  const alerts = picked ? allAlerts.filter(({ alertId }) => picked.has(alertId)) : allAlerts;

  const hasRunFacts =
    ruleName !== undefined ||
    severity !== undefined ||
    ruleType !== undefined ||
    prevalenceLine !== undefined ||
    topSources.length > 0 ||
    noiseLine !== undefined ||
    closeHistoryLine !== undefined ||
    closeReasons.length > 0 ||
    entities.length > 0;

  return (
    <EuiText size="xs" data-test-subj="evidenceFacts">
      {hasRunFacts ? (
        <FactList>
          {ruleName !== undefined ? (
            <FactRow testSubj="evidenceFactsRuleName" label={EVIDENCE_LABELS.rule}>
              {ruleName}
            </FactRow>
          ) : null}
          {severity !== undefined ? (
            <FactRow testSubj="evidenceFactsRuleSeverity" label={EVIDENCE_LABELS.severity}>
              {labelOrRaw(GRAPH_SEVERITY_LABELS, severity)}
            </FactRow>
          ) : null}
          {ruleType !== undefined ? (
            <FactRow testSubj="evidenceFactsRuleType" label={EVIDENCE_LABELS.ruleType}>
              {ruleType}
            </FactRow>
          ) : null}
          {prevalenceLine !== undefined ? (
            <FactRow testSubj="evidenceFactsPrevalence" label={EVIDENCE_LABELS.prevalence}>
              {prevalenceLine}
            </FactRow>
          ) : null}
          {topSources.length > 0 ? (
            <FactRow testSubj="evidenceFactsTopSources" label={EVIDENCE_LABELS.topSources}>
              <ul
                css={css`
                  margin: 0;
                  padding: 0;
                  list-style: none;
                `}
              >
                {topSources.map(({ name, alerts: sourceAlerts }, index) => (
                  <li key={`${name}-${index}`}>{getEvidenceTopSourceLabel(name, sourceAlerts)}</li>
                ))}
              </ul>
            </FactRow>
          ) : null}
          {noiseLine !== undefined ? (
            <FactRow testSubj="evidenceFactsNoise" label={EVIDENCE_LABELS.noise}>
              {noiseLine}
            </FactRow>
          ) : null}
          {closeHistoryLine !== undefined ? (
            <FactRow testSubj="evidenceFactsCloseHistory" label={EVIDENCE_LABELS.closeHistory}>
              {closeHistoryLine}
            </FactRow>
          ) : null}
          {closeReasons.length > 0 ? (
            <FactRow testSubj="evidenceFactsCloseReasons" label={EVIDENCE_LABELS.closeReasons}>
              <ul
                css={css`
                  margin: 0;
                  padding: 0;
                  list-style: none;
                `}
              >
                {closeReasons.map((reason, index) => (
                  <li key={`${reason}-${index}`}>{reason}</li>
                ))}
              </ul>
            </FactRow>
          ) : null}
          {entities.length > 0 ? (
            <FactRow testSubj="evidenceFactsEntities" label={EVIDENCE_LABELS.entities}>
              <ul
                css={css`
                  margin: 0;
                  padding: 0;
                  list-style: none;
                `}
              >
                {entities.map((entity, index) => (
                  <li key={`${entity}-${index}`}>{entity}</li>
                ))}
              </ul>
            </FactRow>
          ) : null}
        </FactList>
      ) : null}

      {alerts.length > 0 ? (
        <div data-test-subj="evidenceFactsAlerts">
          <strong>{EVIDENCE_LABELS.alerts}</strong>
          <div
            css={css`
              max-height: ${euiTheme.base * 20}px;
              overflow-y: auto;
            `}
          >
            {alerts.map((alert) => (
              <AlertEvidence
                key={alert.alertId}
                alert={alert}
                href={getAlertHref?.(alert.alertId)}
              />
            ))}
          </div>
        </div>
      ) : null}

      {truncated === true && isCount(alertCount) && allAlerts.length > 0 ? (
        <p data-test-subj="evidenceFactsTruncated">
          {getEvidenceTruncatedLabel(allAlerts.length, alertCount)}
        </p>
      ) : null}
    </EuiText>
  );
};
