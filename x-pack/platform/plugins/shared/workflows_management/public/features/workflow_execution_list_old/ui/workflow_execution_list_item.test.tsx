/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { buildTriggerQuotaSkipReason, ExecutionStatus } from '@kbn/workflows';
import { WorkflowExecutionListItem } from './workflow_execution_list_item';

jest.mock('../../../shared/ui/formatted_relative_enhanced/formatted_relative_enhanced', () => ({
  FormattedRelativeEnhanced: ({ value }: { value: Date }) => <span>{value.toISOString()}</span>,
}));

jest.mock('../../../shared/ui/use_formatted_date', () => ({
  useGetFormattedDateTime: () => (date: Date) => date.toISOString(),
}));

const executedByProfile: UserProfileWithAvatar = {
  uid: 'u_tal',
  enabled: true,
  user: {
    username: 'tal',
    full_name: 'Tal Borenstein',
    email: 'tal.borenstein@elastic.co',
  },
  data: {},
};

const defaultProps = {
  status: ExecutionStatus.COMPLETED,
  isTestRun: false,
  startedAt: new Date('2026-01-01T00:00:00Z'),
  duration: 1000,
  executedByProfile,
  triggeredBy: 'manual',
};

describe('WorkflowExecutionListItem', () => {
  it('shows the quota skip reason for a skipped execution', () => {
    const cancellationReason = buildTriggerQuotaSkipReason({
      max: 20,
      window: '1d',
      key: 'alerts',
      resetsAt: '2026-01-02T00:00:00.000Z',
    });
    render(
      <WorkflowExecutionListItem
        {...defaultProps}
        status={ExecutionStatus.SKIPPED}
        cancellationReason={cancellationReason}
      />
    );
    expect(screen.getByText(cancellationReason)).toBeInTheDocument();
  });

  describe('showExecutor feature flag', () => {
    it('should not render executor when showExecutor is false (default)', () => {
      render(<WorkflowExecutionListItem {...defaultProps} />);

      expect(screen.queryByText('Tal Borenstein')).not.toBeInTheDocument();
    });

    it('should not render executor when showExecutor is explicitly false', () => {
      render(<WorkflowExecutionListItem {...defaultProps} showExecutor={false} />);

      expect(screen.queryByText('Tal Borenstein')).not.toBeInTheDocument();
    });

    it('should render executor when showExecutor is true and the profile is resolved', () => {
      render(<WorkflowExecutionListItem {...defaultProps} showExecutor={true} />);

      expect(screen.getByText('Tal Borenstein')).toBeInTheDocument();
    });

    it('should render unresolved executor labels when provided', () => {
      render(
        <WorkflowExecutionListItem
          {...defaultProps}
          executedByLabel="elastic"
          executedByProfile={undefined}
          showExecutor={true}
        />
      );

      expect(screen.getByText('elastic')).toBeInTheDocument();
    });

    it('should not render unresolved executor values without a label', () => {
      render(
        <WorkflowExecutionListItem
          {...defaultProps}
          executedByProfile={undefined}
          showExecutor={true}
        />
      );

      expect(screen.queryByText('Tal Borenstein')).not.toBeInTheDocument();
    });
  });
});
