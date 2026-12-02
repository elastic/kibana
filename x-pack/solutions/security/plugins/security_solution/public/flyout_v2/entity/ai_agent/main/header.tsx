/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { FlyoutTitle } from '../../../shared/components/flyout_title';
import { RiskLevelBadge } from '../../shared/components/risk_level_badge';
import { ONE_WEEK_IN_HOURS } from '../../shared/constants';
import type {
  AgentIdentity,
  AgentRow,
} from '../../../../entity_analytics/components/ai_security/types';
import { getAgentIconType } from '../../../../entity_analytics/components/ai_security/components/agent_logo';
import { getUnsanctionedAiAgentsWatchlistSavedObjectId } from '../../../../../common/entity_analytics/watchlists/constants';
import { AI_AGENT_TEST_IDS } from './test_ids';
import { ENTITY_TYPE_BADGE, RUNNING_NOW } from './translations';
import { UnsanctionedBadge } from '../../../../entity_analytics/components/ai_security/components/agent_status_badges';

/** The agent is on the space's prebuilt "Unsanctioned AI agents" watchlist, matched by ID. */
export const isUnsanctionedAgent = (agent: AgentRow | undefined, spaceId: string | undefined) =>
  !!agent &&
  !!spaceId &&
  agent.watchlistIds.includes(getUnsanctionedAiAgentsWatchlistSavedObjectId(spaceId));

export interface AiAgentHeaderProps {
  readonly identity: AgentIdentity;
  readonly agent?: AgentRow;
  /** The person and the tool, such as "Avery Quinn's Claude Code", or the install's name. */
  readonly title: string;
  /** The account email, under a title that names the person. */
  readonly subtitle?: string;
  readonly isLoading: boolean;
  readonly isUnsanctioned?: boolean;
  /** A session's root process has a start event and no end event, within the running cap. */
  readonly isRunning?: boolean;
  /** Sessions in the last 30 days. `truncated` when the read hit its limit, so it's a minimum. */
  readonly sessionCount?: { readonly count: number; readonly truncated: boolean };
}

const SessionCount = ({ count, truncated }: { count: number; truncated: boolean }) =>
  truncated ? (
    <FormattedMessage
      id="xpack.securitySolution.flyout.entityDetails.aiAgent.header.sessionCountAtLeast"
      defaultMessage="At least {count, plural, one {# session} other {# sessions}} in 30 days"
      values={{ count }}
    />
  ) : (
    <FormattedMessage
      id="xpack.securitySolution.flyout.entityDetails.aiAgent.header.sessionCount"
      defaultMessage="{count, plural, one {# session} other {# sessions}} in 30 days"
      values={{ count }}
    />
  );

/**
 * Title, badges, last seen and sessions in 30 days. Badges: entity type, "Unsanctioned" (which takes precedence over
 * the other watchlists, kept out of the header), risk level when scored and "Running now".
 */
export const AiAgentHeader = memo(
  ({
    identity,
    agent,
    title,
    subtitle,
    isLoading,
    isUnsanctioned = false,
    isRunning = false,
    sessionCount,
  }: AiAgentHeaderProps) => {
    return (
      <div data-test-subj={AI_AGENT_TEST_IDS.header}>
        <FlyoutTitle title={title} iconType={getAgentIconType(identity.agentName)} />
        {subtitle && (
          <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.headerSubtitle}>
            {subtitle}
          </EuiText>
        )}
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{ENTITY_TYPE_BADGE}</EuiBadge>
          </EuiFlexItem>
          {isUnsanctioned && (
            <EuiFlexItem grow={false}>
              <UnsanctionedBadge data-test-subj={AI_AGENT_TEST_IDS.unsanctionedBadge} />
            </EuiFlexItem>
          )}
          {agent?.riskLevel && (
            <EuiFlexItem grow={false} data-test-subj={AI_AGENT_TEST_IDS.riskBadge}>
              <RiskLevelBadge riskLevel={agent.riskLevel} />
            </EuiFlexItem>
          )}
          {isRunning && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="accent" data-test-subj={AI_AGENT_TEST_IDS.headerRunning}>
                {RUNNING_NOW}
              </EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        {isLoading ? (
          <>
            <EuiSpacer size="s" />
            <EuiSkeletonText lines={1} size="xs" />
          </>
        ) : (
          (agent?.lastSeen || sessionCount) && (
            <>
              <EuiSpacer size="s" />
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
                {agent?.lastSeen && (
                  <EuiFlexItem grow={false}>
                    <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.lastSeen}>
                      <FormattedMessage
                        id="xpack.securitySolution.flyout.entityDetails.aiAgent.header.lastSeenAt"
                        defaultMessage="Last seen {time}"
                        values={{
                          time: (
                            <FormattedRelativePreferenceDate
                              value={agent.lastSeen}
                              relativeThresholdInHrs={ONE_WEEK_IN_HOURS}
                            />
                          ),
                        }}
                      />
                    </EuiText>
                  </EuiFlexItem>
                )}
                {sessionCount && (
                  <EuiFlexItem grow={false}>
                    <EuiText
                      size="xs"
                      color="subdued"
                      data-test-subj={AI_AGENT_TEST_IDS.headerSessionCount}
                    >
                      <SessionCount {...sessionCount} />
                    </EuiText>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </>
          )
        )}
      </div>
    );
  }
);
AiAgentHeader.displayName = 'AiAgentHeader';
