/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import { EuiCode, EuiDescriptionList } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type {
  AiPolicyDefinition,
  PolicySourceId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { NONE, SOURCE_NAME } from './translations';

const PREFIX = 'xpack.securitySolution.entityAnalytics.aiSecurity.policies.condition';

/** What a policy compares and how, in words, for each kind of approved value. */
const KIND_WORDS: Readonly<
  Record<AiPolicyDefinition['valueKind'], { match: string; comparison: string; summary: string }>
> = {
  domain: {
    match: i18n.translate(`${PREFIX}.domain`, { defaultMessage: 'Recorded account domain' }),
    comparison: i18n.translate(`${PREFIX}.outsideApprovedDomains`, {
      defaultMessage: 'Outside approved domains',
    }),
    summary: i18n.translate(`${PREFIX}.domainSummary`, {
      defaultMessage: 'Recorded account domain outside approved domains',
    }),
  },
  tool: {
    match: i18n.translate(`${PREFIX}.tool`, { defaultMessage: 'AI tool' }),
    comparison: i18n.translate(`${PREFIX}.outsideApprovedTools`, {
      defaultMessage: 'Outside approved tools',
    }),
    summary: i18n.translate(`${PREFIX}.toolSummary`, {
      defaultMessage: 'AI tool outside approved tools',
    }),
  },
  host: {
    match: i18n.translate(`${PREFIX}.host`, {
      defaultMessage: 'Machine, for a launch with permission prompts off',
    }),
    comparison: i18n.translate(`${PREFIX}.outsideApprovedMachines`, {
      defaultMessage: 'Outside approved machines',
    }),
    summary: i18n.translate(`${PREFIX}.hostSummary`, {
      defaultMessage: 'Permission prompts off on a machine outside approved machines',
    }),
  },
  connector_action: {
    match: i18n.translate(`${PREFIX}.connectorAction`, {
      defaultMessage: 'Connector and action',
    }),
    comparison: i18n.translate(`${PREFIX}.outsideApprovedConnectorActions`, {
      defaultMessage: 'Outside approved connector actions',
    }),
    summary: i18n.translate(`${PREFIX}.connectorActionSummary`, {
      defaultMessage: 'Connector action outside approved connector actions',
    }),
  },
  mcp_server: {
    match: i18n.translate(`${PREFIX}.mcpServer`, { defaultMessage: 'MCP server' }),
    comparison: i18n.translate(`${PREFIX}.outsideApprovedMcpServers`, {
      defaultMessage: 'Outside approved MCP servers',
    }),
    summary: i18n.translate(`${PREFIX}.mcpServerSummary`, {
      defaultMessage: 'MCP server outside approved MCP servers',
    }),
  },
};

const matchKey = (kind: AiPolicyDefinition['valueKind']): string => KIND_WORDS[kind].match;

const comparison = (kind: AiPolicyDefinition['valueKind']): string => KIND_WORDS[kind].comparison;

export const policyConditionSummary = ({ valueKind }: AiPolicyDefinition): string =>
  KIND_WORDS[valueKind].summary;

export const OBSERVED_VALUE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.policies.condition.observed',
  { defaultMessage: 'Observed value' }
);

export const ObservedPolicyValue = ({
  value,
  cannotEvaluate,
}: {
  value?: string;
  cannotEvaluate?: boolean;
}) => {
  if (cannotEvaluate) {
    return i18n.translate(
      'xpack.securitySolution.entityAnalytics.aiSecurity.policies.condition.cannotEvaluate',
      {
        defaultMessage: 'Cannot evaluate',
      }
    );
  }
  return value ? (
    <EuiCode>{value}</EuiCode>
  ) : (
    i18n.translate(
      'xpack.securitySolution.entityAnalytics.aiSecurity.policies.condition.unrecorded',
      {
        defaultMessage: 'Value unrecorded',
      }
    )
  );
};

export const PolicyCondition = ({
  definition,
  approved,
  observation,
}: {
  definition: AiPolicyDefinition;
  approved: ReactNode;
  observation?: {
    source: PolicySourceId;
    value?: string;
  };
}) => {
  const inputs = (observation ? [observation.source] : definition.sources).map((source) => {
    const input = definition.matchInputs[source];
    if (!input) return null;
    return (
      <div key={source}>
        {'field' in input ? (
          <FormattedMessage
            id="xpack.securitySolution.entityAnalytics.aiSecurity.policies.condition.sourceField"
            defaultMessage="{source} · Lower-cased from {field}"
            values={{ source: SOURCE_NAME(source), field: <EuiCode>{input.field}</EuiCode> }}
          />
        ) : (
          <FormattedMessage
            id="xpack.securitySolution.entityAnalytics.aiSecurity.policies.condition.sourceValue"
            defaultMessage="{source} · {value} from the source"
            values={{ source: SOURCE_NAME(source), value: <EuiCode>{input.value}</EuiCode> }}
          />
        )}
      </div>
    );
  });
  return (
    <EuiDescriptionList
      type="column"
      compressed
      data-test-subj="aiSecurityPolicyCondition"
      listItems={[
        {
          title: i18n.translate(
            'xpack.securitySolution.entityAnalytics.aiSecurity.policies.condition.matchOn',
            {
              defaultMessage: 'Match on',
            }
          ),
          description: (
            <>
              {matchKey(definition.valueKind)}
              {inputs}
            </>
          ),
        },
        {
          title: i18n.translate(
            'xpack.securitySolution.entityAnalytics.aiSecurity.policies.condition.comparison',
            {
              defaultMessage: 'Comparison',
            }
          ),
          description: comparison(definition.valueKind),
        },
        ...(observation
          ? [
              {
                title: OBSERVED_VALUE,
                description: <ObservedPolicyValue value={observation.value} />,
              },
            ]
          : []),
        {
          title: definition.valuesLabel,
          description: approved ?? NONE,
        },
      ]}
    />
  );
};
