/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSkeletonText,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { MockBadge } from '../components/agent_status_badges';
import { getAgentIconType } from '../components/agent_logo';
import { DetectionSeverityBadge } from '../components/detection_badge';
import { getAgentDisplayName } from '../utils';
import { leadTitle, shortenCommand, type Lead } from './where_to_investigate';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.whereToInvestigate';

const TITLE = i18n.translate(`${ID}.title`, { defaultMessage: 'Where to investigate' });
const NOTHING = i18n.translate(`${ID}.nothing`, {
  defaultMessage: 'No open alert or policy finding in the last 30 days.',
});
const LOADING = i18n.translate(`${ID}.loading`, { defaultMessage: 'Finding where to investigate' });
const OPEN = i18n.translate(`${ID}.open`, { defaultMessage: 'Open' });
const OPEN_LEAD = (title: string) =>
  i18n.translate(`${ID}.openLead`, { defaultMessage: 'Open {title}', values: { title } });
const VIEW_ACTIVITY = i18n.translate(`${ID}.viewActivity`, {
  defaultMessage: 'View matching activity',
});
const ALERT_KIND = i18n.translate(`${ID}.alertKind`, { defaultMessage: 'Alert' });
const POLICY_KIND = (matches: number | undefined) =>
  matches === undefined
    ? i18n.translate(`${ID}.policyKind`, { defaultMessage: 'Policy finding' })
    : i18n.translate(`${ID}.policyKindMatches`, {
        defaultMessage: 'Policy finding · {matches, plural, one {# match} other {# matches}}',
        values: { matches },
      });
const ALSO = (names: string) =>
  i18n.translate(`${ID}.also`, { defaultMessage: 'Also: {names}', values: { names } });

export const WHERE_TO_INVESTIGATE_TEST_ID = 'aiSecurityWhereToInvestigate';

const ICON_SLOT = 20;
const SEVERITY_WIDTH = 88;
const ACTION_WIDTH = 72;

const USER_RISK = (score: number) =>
  i18n.translate(`${ID}.userRisk`, {
    defaultMessage: 'User risk score {score}',
    values: { score: Math.round(score * 100) / 100 },
  });

/**
 * One lead, read in an order: how serious it is and what was detected, whose it is and where, then what was done.
 * The risk comes first because that is what the row is for.
 */
const LeadRow = ({
  lead,
  onOpen,
  accent,
  last,
}: {
  lead: Lead;
  onOpen: (lead: Lead) => void;
  accent: boolean;
  last: boolean;
}) => {
  const { euiTheme } = useEuiTheme();
  const policy = lead.reasons.find(({ kind }) => kind === 'policy');
  const title = leadTitle(lead);
  const evidence = lead.evidence
    ? lead.evidence.isCommand
      ? shortenCommand(lead.evidence.text)
      : lead.evidence.text
    : undefined;
  return (
    // One keyboard stop opens the lead, and the whole row is its target.
    <button
      type="button"
      onClick={() => onOpen(lead)}
      aria-label={OPEN_LEAD(title)}
      data-test-subj="aiSecurityLead"
      css={css`
        display: grid;
        grid-template-columns: ${ICON_SLOT}px ${SEVERITY_WIDTH}px minmax(0, 1fr) ${ACTION_WIDTH}px;
        column-gap: ${euiTheme.size.m};
        align-items: center;
        width: 100%;
        text-align: left;
        font: inherit;
        color: inherit;
        cursor: pointer;
        border: 0;
        border-left: 3px solid ${accent ? euiTheme.colors.danger : 'transparent'};
        border-bottom: ${last ? 0 : euiTheme.border.thin};
        background: ${accent ? 'rgba(189, 39, 30, 0.07)' : 'transparent'};
        padding: 10px ${euiTheme.size.base};
        &:hover {
          background: ${
            accent ? euiTheme.colors.backgroundLightDanger : euiTheme.colors.backgroundBaseSubdued
          };
          box-shadow: inset 0 0 0 9999px ${accent ? 'rgba(189, 39, 30, 0.04)' : 'transparent'};
        }
        &:focus-visible {
          outline: ${euiTheme.border.width.thick} solid ${euiTheme.colors.primary};
          outline-offset: -2px;
        }
      `}
    >
      <EuiIcon type={getAgentIconType(lead.tool)} size="m" aria-hidden={true} />
      {/* The severity is centred against the row's three lines, as the tool's icon is. */}
      <div data-test-subj="aiSecurityLeadSeverity">
        <DetectionSeverityBadge severity={lead.severity} />
      </div>
      <div
        css={css`
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          row-gap: 2px;
          align-items: baseline;
          min-width: 0;
        `}
      >
        <EuiFlexGroup
          gutterSize="s"
          alignItems="baseline"
          responsive={false}
          wrap={false}
          css={{ minWidth: 0 }}
        >
          <EuiFlexItem css={{ minWidth: 0 }}>
            <EuiText
              size="s"
              className="eui-textTruncate"
              title={title}
              data-test-subj="aiSecurityLeadTitle"
            >
              <strong>{title}</strong>
            </EuiText>
          </EuiFlexItem>
          {lead.isMock && (
            <EuiFlexItem grow={false}>
              <MockBadge />
            </EuiFlexItem>
          )}
          {/* Which it is, in grey: an alert, or a policy finding and how many actions it still matches. */}
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued" data-test-subj="aiSecurityLeadKind">
              {policy ? POLICY_KIND(policy.matches) : ALERT_KIND}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiText
          size="xs"
          color="subdued"
          className="eui-textTruncate"
          data-test-subj="aiSecurityLeadSubject"
        >
          {lead.who && (
            <>
              {lead.who.isUser ? <strong>{lead.who.name}</strong> : lead.who.name}
              {lead.who.risk !== undefined && (
                <>
                  {' '}
                  <span title={USER_RISK(lead.who.risk)} data-test-subj="aiSecurityLeadRisk">
                    {Math.round(lead.who.risk)}
                  </span>
                </>
              )}
              {' · '}
            </>
          )}
          {[getAgentDisplayName(lead.tool), lead.machine].filter(Boolean).join(' · ')}
        </EuiText>
        {evidence && (
          <>
            <code
              title={lead.evidence?.text}
              className="eui-textTruncate"
              data-test-subj="aiSecurityLeadEvidence"
              css={{
                fontFamily: euiTheme.font.familyCode,
                fontSize: euiTheme.size.m,
                color: euiTheme.colors.textSubdued,
                display: 'block',
              }}
            >
              {evidence}
            </code>
          </>
        )}
        {lead.reasons.length > 1 && (
          <>
            <EuiText size="xs" color="subdued" data-test-subj="aiSecurityLeadAlso">
              {ALSO(
                lead.reasons
                  .slice(1)
                  .map(({ name }) => name)
                  .join(', ')
              )}
            </EuiText>
          </>
        )}
      </div>
      <EuiText
        size="s"
        color="primary"
        css={{ textAlign: 'right', whiteSpace: 'nowrap' }}
        data-test-subj="aiSecurityLeadOpen"
      >
        {OPEN} <EuiIcon type="chevronSingleRight" size="s" aria-hidden={true} />
      </EuiText>
    </button>
  );
};

/** Up to four actions to look at first, each named by the rule or policy that put it here. */
export const WhereToInvestigate = ({
  leads,
  loading = false,
  onOpen,
  onViewActivity,
}: {
  leads: readonly Lead[];
  /** What ranks the leads hasn't all arrived. The list is held back so it never reorders once shown. */
  loading?: boolean;
  onOpen: (lead: Lead) => void;
  onViewActivity: () => void;
}) => (
  <EuiPanel
    hasBorder
    hasShadow={false}
    paddingSize="none"
    data-test-subj={WHERE_TO_INVESTIGATE_TEST_ID}
  >
    <EuiFlexGroup alignItems="center" responsive={false} css={{ padding: '12px 16px' }}>
      <EuiFlexItem>
        <EuiTitle size="s">
          <h3>{TITLE}</h3>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="xs"
          iconType="chevronSingleRight"
          iconSide="right"
          onClick={onViewActivity}
          data-test-subj="aiSecurityLeadsViewActivity"
        >
          {VIEW_ACTIVITY}
        </EuiButtonEmpty>
      </EuiFlexItem>
    </EuiFlexGroup>
    {loading && (
      <div
        css={{ padding: '0 16px 16px' }}
        role="status"
        aria-label={LOADING}
        data-test-subj="aiSecurityLeadsLoading"
      >
        <EuiSkeletonText lines={3} size="s" />
      </div>
    )}
    {!loading && leads.length === 0 && (
      <EuiText size="s" color="subdued" css={{ padding: '0 16px 16px' }}>
        {NOTHING}
      </EuiText>
    )}
    {(loading ? [] : leads).map((lead, index) => (
      <LeadRow
        key={lead.key}
        lead={lead}
        onOpen={onOpen}
        accent={index === 0 && lead.severity.toLowerCase() === 'critical'}
        last={index === leads.length - 1}
      />
    ))}
  </EuiPanel>
);
