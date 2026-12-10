/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiText, EuiToolTip } from '@elastic/eui';
import {
  getPolicyRiskScore,
  type AiPolicyDefinition,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyRule } from './policies_api';
import * as i18n from './translations';

const SEVERITY_COLOR: Record<string, 'default' | 'warning' | 'danger' | 'accent'> = {
  low: 'default',
  medium: 'warning',
  high: 'accent',
  critical: 'danger',
};

export const PolicyMetadata = ({
  definition,
  rule,
  showState = false,
  children,
}: {
  definition: AiPolicyDefinition;
  rule?: PolicyRule;
  showState?: boolean;
  children?: ReactNode;
}) => (
  <EuiFlexGroup gutterSize="s" responsive={false} wrap alignItems="center">
    <EuiFlexItem grow={false}>
      <EuiToolTip content={i18n.SEVERITY_WHY(getPolicyRiskScore(definition.severity))}>
        <EuiBadge
          color={SEVERITY_COLOR[definition.severity] ?? 'hollow'}
          tabIndex={0}
          data-test-subj={`aiSecurityPolicySeverity-${definition.id}`}
        >
          {i18n.SEVERITY(definition.severity)}
        </EuiBadge>
      </EuiToolTip>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiToolTip content={i18n.REVISION_NOTE}>
        <EuiText
          size="xs"
          color="subdued"
          tabIndex={0}
          data-test-subj={`aiSecurityPolicyRevision-${definition.id}`}
        >
          {[
            definition.sources.map((source) => i18n.SOURCE_NAME(source)).join(', '),
            showState && rule ? (rule.enabled ? i18n.POLICY_ON : i18n.POLICY_OFF) : undefined,
            rule ? i18n.REVISION(rule.version) : undefined,
          ]
            .filter(Boolean)
            .join(' · ')}
        </EuiText>
      </EuiToolTip>
    </EuiFlexItem>
    {definition.owaspIds && definition.owaspIds.length > 0 && (
      <EuiFlexItem grow={false}>
        <EuiToolTip
          title={i18n.OWASP_LIST_NAME}
          content={definition.owaspIds.map((id) => (
            <div key={id}>{`${id} ${i18n.OWASP_TITLE(id)}`}</div>
          ))}
        >
          <EuiBadge
            color="hollow"
            tabIndex={0}
            data-test-subj={`aiSecurityPolicyOwasp-${definition.id}`}
          >
            {`${i18n.OWASP_LABEL} ${definition.owaspIds.join(', ')}`}
          </EuiBadge>
        </EuiToolTip>
      </EuiFlexItem>
    )}
    {children}
  </EuiFlexGroup>
);
