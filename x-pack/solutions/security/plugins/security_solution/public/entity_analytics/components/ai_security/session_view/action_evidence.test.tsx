/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import {
  describeCandidates,
  describeObserved,
  getS3Bucket,
  useCandidateEffects,
  useObservedEvents,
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

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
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

  it('reads the events found for the processes, and nothing for an action with no process', async () => {
    jest.mocked(esqlRecords).mockClear();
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
    const { result } = renderHook(() => useObservedEvents(['p1']), { wrapper });
    await waitFor(() =>
      expect(result.current.data?.[0]).toMatchObject({
        id: 'e1',
        kind: 'file',
        action: 'creation',
        process: 'tar',
        path: '/home/u/agent-kit/install.sh',
      })
    );
    jest.mocked(esqlRecords).mockClear();
    renderHook(() => useObservedEvents([]), { wrapper });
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

  it('says a candidate in words, and never as a confirmed result', () => {
    expect(describeCandidates(3)).toBe('Possible: 3 S3 delete requests');
    expect(describeCandidates(1)).toBe('Possible: 1 S3 delete request');
  });

  it('reads CloudTrail delete requests on the bucket the command names, and labels mock records', async () => {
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
    const { result } = renderHook(
      () => useCandidateEffects('example-release-artifacts', '2026-12-07T04:23:33.000Z'),
      { wrapper }
    );
    await waitFor(() =>
      expect(result.current.data?.[0]).toMatchObject({
        action: 'DeleteObjects',
        objects: ['arn:aws:s3:::example-release-artifacts/a'],
        isMock: true,
      })
    );
  });

  it('reads nothing when the command names no bucket', () => {
    jest.mocked(optionalRecords).mockClear();
    renderHook(() => useCandidateEffects(undefined, '2026-12-07T04:23:33.000Z'), { wrapper });
    expect(optionalRecords).not.toHaveBeenCalled();
  });
});
