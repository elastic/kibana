/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiPanel, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useRequesterAccounts } from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_agents';
import { AgentSources } from '../../../../../entity_analytics/components/ai_security/components/seen_by_cell';
import { STORE_ADDS_LINE } from '../../../../../entity_analytics/components/ai_security/translations';
import type { AgentIdentity } from '../../../../../entity_analytics/components/ai_security/types';
import {
  getAccountEmail,
  getAgentDisplayName,
} from '../../../../../entity_analytics/components/ai_security/utils';
import { AI_AGENT_TEST_IDS } from '../test_ids';
import { SEEN_BY } from '../translations';

const REQUESTER = i18n.translate('xpack.securitySolution.flyout.entity.aiAgent.noRow.requester', {
  defaultMessage: 'Requester',
});
const REPORTED_BY_VENDOR = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAgent.noRow.reportedByVendor',
  { defaultMessage: 'The account the sources reported. Not linked to a person.' }
);
const PERSON = i18n.translate('xpack.securitySolution.flyout.entity.aiAgent.noRow.person', {
  defaultMessage: 'Person',
});
const PERSON_RISK = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAgent.noRow.personRisk',
  { defaultMessage: "Person's risk" }
);
const INSTALL = i18n.translate('xpack.securitySolution.flyout.entity.aiAgent.noRow.install', {
  defaultMessage: 'Machine and OS account',
});

/**
 * What the flyout knows about an agent Entity Store has no row for, which is every agent in a space
 * where the store isn't installed: who it is from its ID and which sources saw its sessions. Risk,
 * watchlists, criticality and the person need the store, and one line says so.
 */
export const SummaryWithoutRow = ({
  identity,
  sources,
}: {
  identity: AgentIdentity;
  /** `endpoint`, `claude_code` or `cursor`, from the agent's session summaries. */
  sources: readonly string[];
}) => {
  const requester = useRequesterAccounts([identity.entityId]);
  const lookup = requester.data?.byAgentId.get(identity.entityId);
  const person = lookup?.person;
  // The line about the store is for a space that has none. A store with users and no agents does
  // hold the requester, so the person comes from the requester's own user row.
  const storeMissing = requester.data?.installed === false;
  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={AI_AGENT_TEST_IDS.summaryWithoutRow}>
      <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {identity.isAccountRow ? REQUESTER : INSTALL}
          </EuiText>
          <EuiText size="s">
            <strong>
              {identity.isAccountRow
                ? getAccountEmail(identity.entityId)
                : `${identity.userName}@${identity.hostId}`}
            </strong>
          </EuiText>
          {identity.isAccountRow && !person && (
            <EuiText size="xs" color="subdued">
              {REPORTED_BY_VENDOR}
            </EuiText>
          )}
        </EuiFlexItem>
        {person && (
          <EuiFlexItem grow={false} data-test-subj={AI_AGENT_TEST_IDS.requesterPerson}>
            <EuiText size="xs" color="subdued">
              {PERSON}
            </EuiText>
            <EuiText size="s">
              <strong>{person.name}</strong>
              {person.emails[0] ? ` ${person.emails[0]}` : ''}
            </EuiText>
            {lookup?.personRisk !== undefined && (
              <EuiText size="xs" color="subdued">
                {`${PERSON_RISK} ${Math.round(lookup.personRisk)}`}
              </EuiText>
            )}
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {SEEN_BY}
          </EuiText>
          <EuiSpacer size="xs" />
          <AgentSources dataSources={sources} />
        </EuiFlexItem>
        {storeMissing && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.storeAdds}>
              {getAgentDisplayName(identity.agentName)} {'\u00b7 '}
              {STORE_ADDS_LINE}
            </EuiText>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </EuiPanel>
  );
};
