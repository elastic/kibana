/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiPanel, EuiText } from '@elastic/eui';
import type { PolicyFinding } from '../../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { MockBadge } from '../../components/agent_status_badges';
import { FindingRiskBadge } from '../finding_risk_badge';
import { POLICIES_TEST_IDS } from '../test_ids';
import * as i18n from '../translations';

const findingTitle = (finding: PolicyFinding): string =>
  finding.source === 'claude_code'
    ? i18n.TOOL_CALL(finding.toolName ?? 'Tool')
    : finding.source === 'chatgpt_enterprise'
      ? i18n.CONNECTOR_CALL(finding.toolName ?? 'Connector')
      : `${i18n.LAUNCH} · ${finding.tool ?? ''}`;

/** The findings of a policy grouped by the revision that first matched them, newest revision first. */
const byRevision = (findings: readonly PolicyFinding[]) =>
  [...new Set(findings.map(({ revision }) => revision))]
    .sort((a, b) => b - a)
    .map((revision) => ({
      revision,
      items: findings.filter((finding) => finding.revision === revision),
    }));

export const FindingsList = ({
  findings,
  onOpenFinding,
  opening,
}: {
  findings: readonly PolicyFinding[];
  onOpenFinding: (finding: PolicyFinding) => void;
  opening: boolean;
}) =>
  findings.length === 0 ? (
    <EuiText size="s" color="subdued">
      {i18n.NO_FINDINGS}
    </EuiText>
  ) : (
    <>
      {byRevision(findings).map(({ revision, items }) => (
        <div key={revision} data-test-subj={`aiSecurityFindingsRevision-${revision}`}>
          <EuiPanel
            color="subdued"
            hasShadow={false}
            borderRadius="none"
            paddingSize="s"
            css={{ marginTop: 8 }}
          >
            <EuiText size="xs">
              <strong>{i18n.REVISION_GROUP(revision, items.length)}</strong>
              {items.some(({ stillMatches }) => !stillMatches) &&
                ` · ${i18n.FINDINGS_RECOVERED(
                  items.filter(({ stillMatches }) => !stillMatches).length
                )}`}
            </EuiText>
          </EuiPanel>
          {items.map((finding) => (
            <EuiFlexGroup
              key={finding.actionKey}
              gutterSize="m"
              alignItems="center"
              responsive={false}
              wrap
              css={{ padding: '8px 12px', borderBottom: '1px solid rgba(105, 112, 125, 0.2)' }}
              data-test-subj={POLICIES_TEST_IDS.finding(finding.actionKey)}
            >
              <EuiFlexItem css={{ minWidth: 160 }}>
                <EuiText size="s">
                  <strong>{findingTitle(finding)}</strong>
                  {finding.account ? ` ${i18n.THROUGH_ACCOUNT(finding.account)}` : ''}
                </EuiText>
                <EuiText size="xs" color="subdued">
                  {finding.outcome && finding.outcome !== 'unknown'
                    ? finding.outcome
                    : i18n.OUTCOME_UNKNOWN}
                  {finding.conversationId
                    ? ` · ${(finding.source === 'chatgpt_enterprise'
                        ? i18n.RUN
                        : i18n.CONVERSATION)(finding.conversationId.slice(0, 8), 1)}`
                    : ''}
                </EuiText>
              </EuiFlexItem>
              {finding.isMock && (
                <EuiFlexItem grow={false}>
                  <MockBadge />
                </EuiFlexItem>
              )}
              {finding.stillMatches && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs">{i18n.MATCHES_NOW}</EuiText>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <FindingRiskBadge finding={finding} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiLink
                  disabled={opening}
                  onClick={() => onOpenFinding(finding)}
                  aria-label={i18n.OPEN_FINDING_ARIA(findingTitle(finding))}
                >
                  {i18n.OPEN_FINDING}
                </EuiLink>
              </EuiFlexItem>
            </EuiFlexGroup>
          ))}
        </div>
      ))}
    </>
  );
