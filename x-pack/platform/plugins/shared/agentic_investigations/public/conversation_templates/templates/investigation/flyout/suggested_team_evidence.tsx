/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { InvestigationSuggestedTeam } from '../../../../../common';

const URL_PATTERN = /https?:\/\/[^\s)]+/;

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

/**
 * Why a team is suggested, in the source's words: the system, a short line, the quote, a link to
 * open it there, and the two decisions. Accept confirms the owner link (and so the service and the
 * team); Reject dismisses it. Pure: the caller decides what each does.
 */
export const SuggestedTeamEvidence: React.FC<{
  suggestion: InvestigationSuggestedTeam;
  /** What this team is suggested as, e.g. "Owns kibana" or "Owns elasticsearch, so it is affected". */
  heading: string;
  acceptLabel: string;
  rejectLabel: string;
  onAccept?: () => void;
  onReject?: () => void;
  isBusy?: boolean;
  testSubject: string;
}> = ({
  suggestion,
  heading,
  acceptLabel,
  rejectLabel,
  onAccept,
  onReject,
  isBusy,
  testSubject,
}) => {
  const { evidence } = suggestion;
  const system = evidenceSystem(suggestion);
  const url = evidence?.evidence?.match(URL_PATTERN)?.[0].replace(/[.,;]+$/, '');
  const quote = evidence?.evidence?.replace(URL_PATTERN, '').replace(/\s+/g, ' ').trim();
  const summary = evidence?.summary;
  const hasDetail = Boolean(summary || quote);
  return (
    <div data-test-subj={testSubject}>
      <EuiText size="xs">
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
      <EuiText size="xs" data-test-subj={`${testSubject}-why`}>
        {summary ? <p>{summary}</p> : null}
        {quote && quote !== summary ? <blockquote>{quote}</blockquote> : null}
        {!hasDetail ? (
          <p>
            {i18n.translate('xpack.agenticInvestigations.ownership.evidence.noDetail', {
              defaultMessage: '{source} reported this. It sent no further detail.',
              values: { source: system ?? 'A source' },
            })}
          </p>
        ) : null}
      </EuiText>
      {url ? (
        <EuiText size="xs">
          <EuiLink href={url} target="_blank" external data-test-subj={`${testSubject}-link`}>
            {i18n.translate('xpack.agenticInvestigations.ownership.evidence.open', {
              defaultMessage: 'Open in {system}',
              values: { system: system ?? 'source' },
            })}
          </EuiLink>
        </EuiText>
      ) : null}
      {onAccept || onReject ? (
        <EuiFlexGroup gutterSize="s" responsive={false} wrap={false} justifyContent="flexEnd">
          {onReject ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                color="text"
                isDisabled={isBusy}
                onClick={onReject}
                data-test-subj={`${testSubject}-reject`}
              >
                {rejectLabel}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}
          {onAccept ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                fill
                isDisabled={isBusy}
                onClick={onAccept}
                data-test-subj={`${testSubject}-accept`}
              >
                {acceptLabel}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ) : null}
    </div>
  );
};
