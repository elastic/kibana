/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useFindingEvidence, usePolicyRevision } from '../hooks/use_policies';
import { FindingEvidence } from './finding_flyout';

jest.mock('../hooks/use_policies');
jest.mock('./finding_risk_badge', () => ({ FindingRiskBadge: () => null }));

const finding: PolicyFinding = {
  policyId: 'tool-not-approved',
  ruleId: 'example-rule',
  groupHash: 'group',
  actionKey: 'call-1',
  revision: 1,
  latestRevision: 2,
  evaluations: 2,
  stillMatches: true,
  source: 'claude_code',
  toolName: 'Bash',
  tool: 'claude_code',
};

const snapshot = {
  id: finding.ruleId,
  version: 1,
  enabled: true,
  metadata: { name: 'Example rule', tags: ['approved:first'] },
  query: { base: '', breach: { segment: '' } },
  schedule: { every: '1m', lookback: '7d' },
};

describe('FindingEvidence', () => {
  beforeEach(() => {
    jest.mocked(useFindingEvidence).mockReturnValue({
      record: {},
      revision: { data: { snapshot } },
    } as unknown as ReturnType<typeof useFindingEvidence>);
  });

  it('uses the source-derived tool and the approved values from the same breach revision', () => {
    jest.mocked(usePolicyRevision).mockReturnValue({
      data: {
        ...snapshot,
        version: 2,
        metadata: { ...snapshot.metadata, tags: ['approved:latest'] },
      },
    } as unknown as ReturnType<typeof usePolicyRevision>);

    render(
      <I18nProvider>
        <FindingEvidence finding={finding} />
      </I18nProvider>
    );

    const condition = within(screen.getByTestId('aiSecurityPolicyCondition'));
    expect(usePolicyRevision).toHaveBeenCalledWith(finding.policyId, 2);
    expect(condition.getByText('Outside approved tools')).toBeInTheDocument();
    expect(condition.getAllByText('claude_code')).toHaveLength(2);
    expect(condition.getByText('latest')).toBeInTheDocument();
    expect(condition.queryByText('Bash')).not.toBeInTheDocument();
    expect(condition.queryByText('first')).not.toBeInTheDocument();
    expect(screen.getByText('first')).toBeInTheDocument();
  });

  it('shows when the evaluated revision is unavailable', () => {
    jest.mocked(usePolicyRevision).mockReturnValue({
      data: undefined,
    } as unknown as ReturnType<typeof usePolicyRevision>);

    render(
      <I18nProvider>
        <FindingEvidence finding={finding} />
      </I18nProvider>
    );

    const condition = within(screen.getByTestId('aiSecurityPolicyCondition'));
    expect(condition.getByText(/snapshot|revision/i)).toBeInTheDocument();
    expect(condition.queryByText('first')).not.toBeInTheDocument();
  });
});
