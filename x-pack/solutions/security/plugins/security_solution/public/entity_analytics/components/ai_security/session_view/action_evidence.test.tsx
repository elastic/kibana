/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import {
  describeObserved,
  getS3Bucket,
  ObservedEvents,
  TargetEffect,
  type ObservedEvent,
} from './action_evidence';
import { esqlRecords, optionalRecords } from '../hooks/esql';

jest.mock('../hooks/esql', () => ({ esqlRecords: jest.fn(), optionalRecords: jest.fn() }));
jest.mock('../../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { data: { search: {} } } }),
}));
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'demo' }));
jest.mock('../../../../common/components/formatted_date', () => ({
  FormattedRelativePreferenceDate: ({ value }: { value: string }) => <span>{value}</span>,
}));

const renderWithClient = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>
  );

const event = (overrides: Partial<ObservedEvent>): ObservedEvent => ({
  id: 'a',
  index: 'i',
  timestamp: '2026-12-07T04:23:30.000Z',
  kind: 'file',
  action: 'creation',
  ...overrides,
});

describe('what the machine observed', () => {
  it('describes a file event and a connection from the fields recorded, and no more', () => {
    expect(describeObserved(event({ path: '/home/u/agent-kit.tar.gz' }))).toBe(
      'Created /home/u/agent-kit.tar.gz'
    );
    expect(describeObserved(event({ kind: 'network', address: '198.51.100.81', port: 443 }))).toBe(
      'Connected to 198.51.100.81:443'
    );
    expect(
      describeObserved(
        event({ kind: 'network', address: '198.51.100.81', port: 443, domain: 's3.example.com' })
      )
    ).toBe('Connected to s3.example.com (198.51.100.81:443)');
  });

  it('lists the events found for the processes, and says "Not recorded" for an action with none', async () => {
    jest.mocked(esqlRecords).mockResolvedValueOnce([
      {
        _id: 'e1',
        _index: 'logs-endpoint.events.file-demo',
        '@timestamp': '2026-12-07T04:23:30.000Z',
        is_network: false,
        'event.action': ['creation'],
        'process.name': 'tar',
        'file.path': '/home/u/agent-kit/install.sh',
      },
    ]);
    const { unmount } = renderWithClient(<ObservedEvents entityIds={['p1']} onOpen={jest.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('aiActionObservedEvent')).toHaveTextContent(
        'Created /home/u/agent-kit/install.sh'
      )
    );
    unmount();
    jest.mocked(esqlRecords).mockResolvedValueOnce([]);
    renderWithClient(<ObservedEvents entityIds={['p2']} onOpen={jest.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('aiActionObservedNone')).toHaveTextContent('Not recorded')
    );
  });

  it('reads nothing for an action with no process', () => {
    jest.mocked(esqlRecords).mockClear();
    renderWithClient(<ObservedEvents entityIds={[]} onOpen={jest.fn()} />);
    expect(esqlRecords).not.toHaveBeenCalled();
  });
});

describe('the target effect', () => {
  it('takes the bucket from the command', () => {
    expect(getS3Bucket('aws s3 rm s3://example-release-artifacts --recursive')).toBe(
      'example-release-artifacts'
    );
    expect(getS3Bucket('ls /tmp')).toBeUndefined();
  });

  it('shows a candidate with its basis, labelled mock, and never as a confirmed result', async () => {
    jest.mocked(optionalRecords).mockResolvedValueOnce({
      failed: false,
      records: [
        {
          _id: 'c1',
          _index: 'logs-aws.cloudtrail-demo',
          '@timestamp': '2026-12-07T04:23:35.000Z',
          'event.action': 'DeleteObjects',
          'aws.cloudtrail.user_identity.arn': 'arn:aws:sts::1:assumed-role/ci/i-1',
          'aws.cloudtrail.resources.arn': [
            'arn:aws:s3:::example-release-artifacts/a',
            'arn:aws:s3:::example-release-artifacts',
          ],
          tags: ['poc-mock'],
        },
      ],
    } as never);
    renderWithClient(
      <TargetEffect
        command="aws s3 rm s3://example-release-artifacts --recursive"
        time="2026-12-07T04:23:33.000Z"
        onOpen={jest.fn()}
      />
    );
    const effect = await screen.findByTestId('aiActionCandidateEffect');
    expect(effect).toHaveTextContent(
      'Possible effect: 1 S3 delete request on example-release-artifacts'
    );
    expect(effect).toHaveTextContent('Mock data');
    expect(screen.getByTestId('aiActionCandidateBasis')).toHaveTextContent(
      'Matched by the bucket the command names and the time of the request'
    );
    expect(screen.getByTestId('aiActionCandidateBasis')).toHaveTextContent(
      'not a confirmed result'
    );
  });

  it('stays "Not recorded" with no bucket in the command, and with no match', async () => {
    renderWithClient(
      <TargetEffect command="ls /tmp" time="2026-12-07T04:23:33.000Z" onOpen={jest.fn()} />
    );
    expect(screen.getByText('Not recorded')).toBeInTheDocument();
    jest.mocked(optionalRecords).mockResolvedValueOnce({ failed: false, records: [] } as never);
    renderWithClient(
      <TargetEffect
        command="aws s3 rm s3://b --recursive"
        time="2026-12-07T04:23:33.000Z"
        onOpen={jest.fn()}
      />
    );
    await waitFor(() => expect(optionalRecords).toHaveBeenCalled());
    expect(screen.getAllByText('Not recorded').length).toBeGreaterThan(0);
  });
});
