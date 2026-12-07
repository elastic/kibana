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
import { leadTitle, type Lead } from './where_to_investigate';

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
const MATCHES = (count: number) =>
  i18n.translate(`${ID}.matches`, {
    defaultMessage: '{count, plural, one {# match} other {# matches}}',
    values: { count },
  });
const ALSO = (names: string) =>
  i18n.translate(`${ID}.also`, { defaultMessage: 'Also: {names}', values: { names } });

export const WHERE_TO_INVESTIGATE_TEST_ID = 'aiSecurityWhereToInvestigate';

const ICON_SLOT = 20;
const STATUS_WIDTH = 168;
const ACTION_WIDTH = 72;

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
  const reason = leadTitle(lead);
  // What happened leads. The rule or policy that raised it sits under it, and the lead is named by it when the
  // source recorded nothing to say.
  const title = lead.what ?? reason;
  return (
    // One keyboard stop opens the lead, and the whole row is its target.
    <button
      type="button"
      onClick={() => onOpen(lead)}
      aria-label={OPEN_LEAD(title)}
      data-test-subj="aiSecurityLead"
      css={css`
        display: grid;
        grid-template-columns: ${ICON_SLOT}px minmax(0, 1fr) ${STATUS_WIDTH}px ${ACTION_WIDTH}px;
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
          background: ${accent
            ? euiTheme.colors.backgroundLightDanger
            : euiTheme.colors.backgroundBaseSubdued};
          box-shadow: inset 0 0 0 9999px ${accent ? 'rgba(189, 39, 30, 0.04)' : 'transparent'};
        }
        &:focus-visible {
          outline: ${euiTheme.border.width.thick} solid ${euiTheme.colors.primary};
          outline-offset: -2px;
        }
        @media (max-width: 900px) {
          grid-template-columns: ${ICON_SLOT}px minmax(0, 1fr) ${ACTION_WIDTH}px;
          row-gap: 4px;
          & > [data-status] {
            grid-column: 2;
            grid-row: 2;
          }
        }
      `}
    >
      <EuiIcon type={getAgentIconType(lead.tool)} size="m" aria-hidden={true} />
      <div css={{ minWidth: 0 }}>
        <EuiText
          size="s"
          className="eui-textTruncate"
          title={title}
          data-test-subj="aiSecurityLeadTitle"
        >
          <strong>{title}</strong>
        </EuiText>
        {lead.what && (
          <EuiText
            size="xs"
            color="subdued"
            css={{ marginTop: 2 }}
            data-test-subj="aiSecurityLeadReason"
          >
            {reason}
          </EuiText>
        )}
        <EuiText
          size="xs"
          color="subdued"
          css={{ marginTop: 2 }}
          data-test-subj="aiSecurityLeadSubject"
        >
          {lead.subject.join(' · ')}
        </EuiText>
        {lead.reasons.length > 1 && (
          <EuiText size="xs" color="subdued" data-test-subj="aiSecurityLeadAlso">
            {ALSO(
              lead.reasons
                .slice(1)
                .map(({ name }) => name)
                .join(', ')
            )}
          </EuiText>
        )}
      </div>
      {/* The status column has one place for severity and another for the match count, so Open never moves. */}
      <EuiFlexGroup
        data-status
        gutterSize="s"
        alignItems="center"
        responsive={false}
        wrap={false}
        css={{ justifyContent: 'flex-start' }}
      >
        {lead.isMock && (
          <EuiFlexItem grow={false}>
            <MockBadge />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false} css={{ minWidth: 64 }}>
          <DetectionSeverityBadge severity={lead.severity} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          {policy?.matches !== undefined && (
            <EuiText size="xs" color="subdued" data-test-subj="aiSecurityLeadMatches">
              {MATCHES(policy.matches)}
            </EuiText>
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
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
