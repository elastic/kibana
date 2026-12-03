/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import {
  EuiAccordion,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiText,
} from '@elastic/eui';
import type { ApprovedLists } from '../../../../../common/entity_analytics/ai_security/approved/approval';
import { getAgentDisplayName } from '../utils';

export const APPROVED_TOOLS_TEST_IDS = {
  root: 'aiSecurityApprovedTools',
  notSet: 'aiSecurityApprovedToolsNotSet',
  setUp: 'aiSecurityApprovedToolsSetUp',
  turnOn: 'aiSecurityApprovedToolsTurnOn',
  toolSwitch: (tool: string) => `aiSecurityApprovedTool-${tool}`,
  domainSwitch: (domain: string) => `aiSecurityApprovedDomain-${domain}`,
} as const;

const TITLE = i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.approved.title', {
  defaultMessage: 'Approved tools',
});
const NOT_SET = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.approved.notSet',
  {
    defaultMessage: 'Approved tools not set',
  }
);
const NOT_SET_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.approved.notSetBody',
  {
    defaultMessage:
      'Set up two lists, approved tools and approved account domains, and two rules that alert on a session outside them.',
  }
);
const SET_UP = i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.approved.setUp', {
  defaultMessage: 'Set up',
});
const ALERTS_OFF = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.approved.alertsOff',
  {
    defaultMessage:
      'The two rules are off. Approve what you use first, then turn them on, or every session alerts.',
  }
);
const TURN_ON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.approved.turnOn',
  { defaultMessage: 'Turn on alerts' }
);
const TOOLS_GROUP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.approved.toolsGroup',
  { defaultMessage: 'Approved tools' }
);
const DOMAINS_GROUP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.approved.domainsGroup',
  { defaultMessage: 'Approved account domains' }
);

export interface ApprovedToolsControlProps {
  /** `undefined` while the lists are not set up. */
  readonly lists: ApprovedLists | undefined;
  /** The tools and domains the session summaries show, each of which gets a switch. */
  readonly toolsSeen: readonly string[];
  readonly domainsSeen: readonly string[];
  readonly isLoading?: boolean;
  readonly isSettingUp?: boolean;
  readonly isTurningOn?: boolean;
  readonly onSetUp: () => void;
  readonly onTurnOn?: () => void;
  readonly onToggleTool: (tool: string, approved: boolean) => void;
  readonly onToggleDomain: (domain: string, approved: boolean) => void;
}

export const ApprovedToolsControl = ({
  lists,
  toolsSeen,
  domainsSeen,
  isLoading = false,
  isSettingUp = false,
  isTurningOn = false,
  onSetUp,
  onTurnOn,
  onToggleTool,
  onToggleDomain,
}: ApprovedToolsControlProps) => {
  if (isLoading) return null;
  return (
    <EuiPanel hasBorder paddingSize="s" data-test-subj={APPROVED_TOOLS_TEST_IDS.root}>
      <EuiAccordion
        id="aiSecurityApprovedToolsAccordion"
        initialIsOpen={!lists}
        buttonContent={<strong>{TITLE}</strong>}
      >
        <EuiSpacer size="s" />
        {!lists ? (
          <EuiFlexGroup alignItems="center" responsive={false} gutterSize="m">
            <EuiFlexItem>
              <EuiText size="s" data-test-subj={APPROVED_TOOLS_TEST_IDS.notSet}>
                <strong>{NOT_SET}</strong>
              </EuiText>
              <EuiText size="xs" color="subdued">
                {NOT_SET_BODY}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                onClick={onSetUp}
                isLoading={isSettingUp}
                data-test-subj={APPROVED_TOOLS_TEST_IDS.setUp}
              >
                {SET_UP}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          <EuiFlexGroup gutterSize="xl" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {TOOLS_GROUP}
              </EuiText>
              {toolsSeen.map((tool) => (
                <EuiSwitch
                  key={tool}
                  compressed
                  label={getAgentDisplayName(tool)}
                  checked={lists.tools.has(tool)}
                  onChange={(event) => onToggleTool(tool, event.target.checked)}
                  data-test-subj={APPROVED_TOOLS_TEST_IDS.toolSwitch(tool)}
                />
              ))}
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {DOMAINS_GROUP}
              </EuiText>
              {domainsSeen.map((domain) => (
                <EuiSwitch
                  key={domain}
                  compressed
                  label={domain}
                  checked={lists.domains.has(domain)}
                  onChange={(event) => onToggleDomain(domain, event.target.checked)}
                  data-test-subj={APPROVED_TOOLS_TEST_IDS.domainSwitch(domain)}
                />
              ))}
            </EuiFlexItem>
          </EuiFlexGroup>
        )}
        {lists && lists.alertsOn === false && (
          <>
            <EuiSpacer size="s" />
            <EuiFlexGroup alignItems="center" responsive={false} gutterSize="m">
              <EuiFlexItem>
                <EuiText size="xs" color="subdued">
                  {ALERTS_OFF}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  onClick={onTurnOn}
                  isLoading={isTurningOn}
                  data-test-subj={APPROVED_TOOLS_TEST_IDS.turnOn}
                >
                  {TURN_ON}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </>
        )}
      </EuiAccordion>
    </EuiPanel>
  );
};
