/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TestProviders } from '../../../../../common/mock';
import { render } from '@testing-library/react';
import React from 'react';
import { mockObservedHostData } from '../../../shared/mocks';
import { getEmptyValue } from '../../../../../common/components/empty_value';
import type { HostItem } from '../../../../../../common/search_strategy';
import { HostPolicyResponseActionStatus } from '../../../../../../common/search_strategy';
import type { HostMetadataInterface } from '../../../../../../common/endpoint/types';
import type { ObservedEntityData } from '../../../shared/components/observed_entity/types';
import { policyFields } from './endpoint_policy_fields';

jest.mock('../../../../../management/hooks/agents/use_get_agent_status');

const TestWrapper = ({ el }: { el: JSX.Element | undefined }) => <>{el}</>;

jest.mock(
  '../../../../../management/hooks/response_actions/use_get_endpoint_pending_actions_summary',
  () => {
    const original = jest.requireActual(
      '../../../../../management/hooks/response_actions/use_get_endpoint_pending_actions_summary'
    );
    return {
      ...original,
      useGetEndpointPendingActionsSummary: () => ({
        pendingActions: [],
        isLoading: false,
        isError: false,
        isTimeout: false,
        fetch: jest.fn(),
      }),
    };
  }
);

describe('Endpoint Policy Fields', () => {
  it('renders policy name', () => {
    const policyName = policyFields[0];

    const { container } = render(<TestWrapper el={policyName.render?.(mockObservedHostData)} />);

    expect(container).toHaveTextContent('policy-name');
  });

  it('renders policy status', () => {
    const policyStatus = policyFields[1];

    const { container } = render(<TestWrapper el={policyStatus.render?.(mockObservedHostData)} />);

    expect(container).toHaveTextContent('failure');
  });

  it('renders agent status', () => {
    const agentStatus = policyFields[3];

    const { container } = render(<TestWrapper el={agentStatus.render?.(mockObservedHostData)} />, {
      wrapper: TestProviders,
    });

    expect(container).toHaveTextContent('Healthy');
  });

  describe('decision logic', () => {
    const hostInfo = mockObservedHostData.details.endpoint?.hostInfo;
    if (!hostInfo) throw new Error('mock host is missing endpoint hostInfo');
    const metadata = hostInfo.metadata;

    const withEndpoint = (endpoint: HostItem['endpoint']): ObservedEntityData<HostItem> => ({
      ...mockObservedHostData,
      details: { ...mockObservedHostData.details, endpoint },
    });

    const withApplied = (
      applied: Partial<HostMetadataInterface['Endpoint']['policy']['applied']>
    ): ObservedEntityData<HostItem> =>
      withEndpoint({
        hostInfo: {
          ...hostInfo,
          metadata: {
            ...metadata,
            Endpoint: {
              ...metadata.Endpoint,
              policy: {
                ...metadata.Endpoint.policy,
                applied: { ...metadata.Endpoint.policy.applied, ...applied },
              },
            },
          },
        },
      });

    it('hides every row when the host has no endpoint details', () => {
      const data = withEndpoint(undefined);

      expect(policyFields.map((field) => field.isVisible?.(data))).toEqual([
        false,
        false,
        false,
        false,
      ]);
      expect(policyFields.map((field) => field.isVisible?.(mockObservedHostData))).toEqual([
        true,
        true,
        true,
        true,
      ]);
    });

    it('renders an empty value for the policy name when it is missing', () => {
      const { container } = render(
        <TestWrapper el={policyFields[0].render?.(withApplied({ name: '' }))} />
      );

      expect(container).toHaveTextContent(getEmptyValue());
    });

    it('renders an empty value for name, status and agent status when hostInfo is missing', () => {
      const data = withEndpoint({});

      policyFields
        .filter((field) => field.render)
        .forEach((field) => {
          const { container, unmount } = render(<TestWrapper el={field.render?.(data)} />);
          expect(container).toHaveTextContent(getEmptyValue());
          unmount();
        });
      expect(policyFields[2].getValues?.(data)).toBeUndefined();
    });

    it('renders a non-failure policy status with its own status as color', () => {
      const { getByText } = render(
        <TestWrapper
          el={policyFields[1].render?.(
            withApplied({ status: HostPolicyResponseActionStatus.success })
          )}
        />
      );

      expect(getByText('success')).toBeInTheDocument();
    });

    it('renders an empty value for the policy status when it is missing', () => {
      const { container } = render(
        <TestWrapper
          el={policyFields[1].render?.(
            withApplied({ status: undefined as unknown as HostPolicyResponseActionStatus })
          )}
        />
      );

      expect(container).toHaveTextContent(getEmptyValue());
    });

    it('returns the agent version as a single-value array, or undefined when missing', () => {
      const sensorVersion = policyFields[2];
      expect(sensorVersion.field).toBe('agent.version');
      expect(sensorVersion.getValues?.(mockObservedHostData)).toEqual(['endpoint-agent-version']);

      const noVersion = withEndpoint({
        hostInfo: {
          ...hostInfo,
          metadata: { ...metadata, agent: { ...metadata.agent, version: '' } },
        },
      });
      expect(sensorVersion.getValues?.(noVersion)).toBeUndefined();
    });
  });
});
