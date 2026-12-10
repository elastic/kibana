/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { InvestigationSuggestedTeam } from '../../../../../common';

export const URL_PATTERN = /https?:\/\/[^\s)]+/;

/** Known systems as people say them; anything else is shown as the source wrote it. */
const SYSTEM_NAMES: Record<string, string> = {
  github: 'GitHub',
  pagerduty: 'PagerDuty',
  rootly: 'Rootly',
  slack: 'Slack',
  elasticsearch: 'Elasticsearch',
  jira: 'Jira',
  opsgenie: 'Opsgenie',
  backstage: 'Backstage',
  investigation: i18n.translate('xpack.agenticInvestigations.ownership.evidence.investigation', {
    defaultMessage: 'Investigation',
  }),
};

const systemName = (id: string): string => SYSTEM_NAMES[id.trim().toLowerCase()] ?? id;

/**
 * The system the proof was read in: the one the source named, else the one the link points to,
 * else whoever reported it.
 */
export const evidenceSystem = (suggestion: InvestigationSuggestedTeam): string | undefined => {
  const { evidence, source } = suggestion;
  if (evidence?.evidence_source) {
    return systemName(evidence.evidence_source);
  }
  const url = evidence?.evidence?.match(URL_PATTERN)?.[0];
  if (url) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      const known = Object.keys(SYSTEM_NAMES).find((id) => host.includes(id));
      if (known) {
        return SYSTEM_NAMES[known];
      }
    } catch {
      // Not a link after all: the reporter is the best name there is.
    }
  }
  const reporter = evidence?.source ?? source;
  return reporter ? systemName(reporter) : undefined;
};

/** Split a suggestion's evidence into the URL (if any), the quote, and the summary. */
export const evidenceParts = (suggestion: InvestigationSuggestedTeam) => {
  const { evidence } = suggestion;
  const url = evidence?.evidence?.match(URL_PATTERN)?.[0].replace(/[.,;]+$/, '');
  const quote = evidence?.evidence?.replace(URL_PATTERN, '').replace(/\s+/g, ' ').trim();
  const summary = evidence?.summary?.trim();
  return {
    system: evidenceSystem(suggestion),
    url,
    quote: quote || undefined,
    summary: summary || undefined,
    hasDetail: Boolean(summary || quote),
  };
};

const clampCss = css`
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
`;

/**
 * One compact suggestion row: team, where it was found, a clamped why, View evidence, and
 * tick/cross. Pure: the caller decides what each action does.
 */
export const SuggestedTeamEvidence: React.FC<{
  suggestion: InvestigationSuggestedTeam;
  /** What this team is suggested as, e.g. "Owns kibana". */
  heading: string;
  acceptLabel: string;
  rejectLabel: string;
  onAccept?: () => void;
  onReject?: () => void;
  onViewEvidence?: () => void;
  isBusy?: boolean;
  testSubject: string;
}> = ({
  suggestion,
  heading,
  acceptLabel,
  rejectLabel,
  onAccept,
  onReject,
  onViewEvidence,
  isBusy,
  testSubject,
}) => {
  const { system, url, quote, summary } = evidenceParts(suggestion);
  const why = summary ?? quote;
  return (
    <div
      data-test-subj={testSubject}
      css={css`
        padding: 8px 12px;
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false} wrap={false}>
        <EuiFlexItem grow>
          <EuiText size="s">
            <strong>{heading}</strong>
          </EuiText>
          <EuiText size="xs" color="subdued" data-test-subj={`${testSubject}-source`}>
            {system
              ? i18n.translate('xpack.agenticInvestigations.ownership.evidence.from', {
                  defaultMessage: 'From {system}',
                  values: { system },
                })
              : i18n.translate('xpack.agenticInvestigations.ownership.evidence.fromRecords', {
                  defaultMessage: 'From the ownership records',
                })}
          </EuiText>
          <EuiText size="xs" data-test-subj={`${testSubject}-why`} css={clampCss}>
            {why ? (
              why
            ) : (
              <span>
                {i18n.translate('xpack.agenticInvestigations.ownership.evidence.noDetail', {
                  defaultMessage: '{source} reported this. It sent no further detail.',
                  values: { source: system ?? 'A source' },
                })}
              </span>
            )}
          </EuiText>
          <EuiFlexGroup
            gutterSize="m"
            responsive={false}
            wrap
            alignItems="center"
            css={css`
              margin-block-start: 4px;
            `}
          >
            {onViewEvidence ? (
              <EuiFlexItem grow={false}>
                <EuiLink
                  onClick={onViewEvidence}
                  data-test-subj={`${testSubject}-viewEvidence`}
                >
                  {i18n.translate('xpack.agenticInvestigations.ownership.evidence.viewEvidence', {
                    defaultMessage: 'View evidence',
                  })}
                </EuiLink>
              </EuiFlexItem>
            ) : null}
            {url ? (
              <EuiFlexItem grow={false}>
                <EuiLink
                  href={url}
                  target="_blank"
                  external
                  data-test-subj={`${testSubject}-link`}
                >
                  {i18n.translate('xpack.agenticInvestigations.ownership.evidence.open', {
                    defaultMessage: 'Open in {system}',
                    values: { system: system ?? 'source' },
                  })}
                </EuiLink>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        </EuiFlexItem>
        {onAccept || onReject ? (
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="xs" responsive={false} wrap={false}>
              {onAccept ? (
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={acceptLabel}>
                    <EuiButtonIcon
                      iconType="check"
                      color="success"
                      size="xs"
                      display="empty"
                      aria-label={acceptLabel}
                      isDisabled={isBusy}
                      onClick={onAccept}
                      data-test-subj={`${testSubject}-accept`}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              ) : null}
              {onReject ? (
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={rejectLabel}>
                    <EuiButtonIcon
                      iconType="cross"
                      color="danger"
                      size="xs"
                      display="empty"
                      aria-label={rejectLabel}
                      isDisabled={isBusy}
                      onClick={onReject}
                      data-test-subj={`${testSubject}-reject`}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
    </div>
  );
};
