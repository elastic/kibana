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
  EuiLink,
  EuiPanel,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { MockBadge } from '../components/agent_status_badges';
import { DetectionSeverityBadge } from '../components/detection_badge';
import { leadTitle, type Lead } from './where_to_investigate';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.whereToInvestigate';

const TITLE = i18n.translate(`${ID}.title`, { defaultMessage: 'Where to investigate' });
const NOTHING = i18n.translate(`${ID}.nothing`, {
  defaultMessage: 'No open alert or policy finding in the last 30 days.',
});
const OPEN = i18n.translate(`${ID}.open`, { defaultMessage: 'Open' });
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

/** Up to four actions to look at first, each named by the rule or policy that put it here. */
export const WhereToInvestigate = ({
  leads,
  onOpen,
  onViewActivity,
}: {
  leads: readonly Lead[];
  onOpen: (lead: Lead) => void;
  onViewActivity: () => void;
}) => (
  <EuiPanel hasBorder paddingSize="m" data-test-subj={WHERE_TO_INVESTIGATE_TEST_ID}>
    <EuiFlexGroup alignItems="center" responsive={false}>
      <EuiFlexItem>
        <EuiTitle size="xs">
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
    {leads.length === 0 && (
      <EuiText size="s" color="subdued">
        {NOTHING}
      </EuiText>
    )}
    {leads.map((lead) => {
      const policy = lead.reasons.find(({ kind }) => kind === 'policy');
      return (
        <EuiFlexGroup
          key={lead.key}
          gutterSize="m"
          alignItems="center"
          responsive={false}
          css={{ paddingTop: 10 }}
          data-test-subj="aiSecurityLead"
        >
          <EuiFlexItem>
            <EuiText size="s" data-test-subj="aiSecurityLeadTitle">
              <strong>{leadTitle(lead)}</strong>
            </EuiText>
            <EuiText size="xs" color="subdued" data-test-subj="aiSecurityLeadSubject">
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
          </EuiFlexItem>
          {lead.isMock && (
            <EuiFlexItem grow={false}>
              <MockBadge />
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <DetectionSeverityBadge severity={lead.severity} />
          </EuiFlexItem>
          {policy?.matches !== undefined && (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued" data-test-subj="aiSecurityLeadMatches">
                {MATCHES(policy.matches)}
              </EuiText>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiLink onClick={() => onOpen(lead)} data-test-subj="aiSecurityLeadOpen">
              {OPEN}
            </EuiLink>
          </EuiFlexItem>
        </EuiFlexGroup>
      );
    })}
  </EuiPanel>
);
