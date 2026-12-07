/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { useGetPackagesQuery } from '@kbn/fleet-plugin/public';
import { useKibana } from '../../../../common/lib/kibana';
import { useSessionsRead } from '../hooks/use_session_summaries';
import { useSourceData } from '../hooks/use_source_data';
import { SourcesTab } from './sources_tab';

jest.mock('@kbn/fleet-plugin/public', () => ({ useGetPackagesQuery: jest.fn() }));
jest.mock('../../../../common/lib/kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../hooks/use_session_summaries', () => ({ useSessionsRead: jest.fn() }));
jest.mock('../hooks/use_source_data', () => ({ useSourceData: jest.fn() }));
jest.mock('../hooks/use_evidence_sources', () => ({
  EVIDENCE_SOURCES: ['aws_cloudtrail'],
  useEvidenceSources: () => ({
    data: new Map([
      ['aws_cloudtrail', { records: 5, latest: '2026-12-07T04:23:37.000Z', isMock: true }],
    ]),
  }),
}));
jest.mock('../../../../common/components/formatted_date', () => ({
  FormattedRelativePreferenceDate: ({ value }: { value: string }) => (
    <span>{`observed ${value}`}</span>
  ),
}));

it('links verified catalogue integrations in the current space with no telemetry', () => {
  const getUrlForApp = jest.fn(
    (app: string, { path }: { path: string }) => `/s/test-space/app/${app}${path}`
  );
  jest.mocked(useKibana).mockReturnValue({
    services: { application: { getUrlForApp } },
  } as unknown as ReturnType<typeof useKibana>);
  jest.mocked(useSessionsRead).mockReturnValue({} as ReturnType<typeof useSessionsRead>);
  jest.mocked(useSourceData).mockReturnValue({} as ReturnType<typeof useSourceData>);
  jest.mocked(useGetPackagesQuery).mockReturnValue({
    data: {
      items: [
        { name: 'endpoint' },
        { name: 'claude_code' },
        { name: 'cursor' },
        { name: 'openai_chatgpt_enterprise' },
      ],
    },
  } as unknown as ReturnType<typeof useGetPackagesQuery>);

  render(<SourcesTab />);

  for (const [label, packageName] of [
    ['Elastic Defend', 'endpoint'],
    ['Claude Code', 'claude_code'],
    ['Cursor', 'cursor'],
    // The source is `chatgpt_enterprise` and its package has another name.
    ['ChatGPT Enterprise', 'openai_chatgpt_enterprise'],
  ]) {
    expect(screen.getByRole('link', { name: label })).toHaveAttribute(
      'href',
      `/s/test-space/app/integrations/detail/${packageName}/overview`
    );
  }
  // Codex has no package in the catalogue, so it stays text.
  expect(screen.getAllByRole('link')).toHaveLength(4);
  expect(screen.queryByRole('link', { name: 'Codex' })).not.toBeInTheDocument();
  expect(screen.getAllByText('No records in 30 days').length).toBeGreaterThan(0);
});

it('leads with when a source was last observed and does not call it collecting', () => {
  jest.mocked(useKibana).mockReturnValue({
    services: { application: { getUrlForApp: jest.fn(() => '/x') } },
  } as unknown as ReturnType<typeof useKibana>);
  jest.mocked(useSessionsRead).mockReturnValue({
    data: {
      stats: {
        bySource: { claude_code: { sessions: 3, lastRecordAt: '2026-12-03T10:00:00.000Z' } },
      },
    },
  } as unknown as ReturnType<typeof useSessionsRead>);
  jest.mocked(useSourceData).mockReturnValue({} as ReturnType<typeof useSourceData>);
  jest.mocked(useGetPackagesQuery).mockReturnValue({
    data: { items: [] },
  } as unknown as ReturnType<typeof useGetPackagesQuery>);

  render(<SourcesTab />);

  expect(screen.getAllByRole('columnheader', { name: 'Last observed' })[0]).toBeInTheDocument();
  expect(screen.queryByText('Collecting')).not.toBeInTheDocument();
  expect(screen.queryByText(/delayed/i)).not.toBeInTheDocument();
  const claudeCode = screen.getByTestId('aiSecuritySource-claude_code');
  expect(claudeCode).not.toHaveTextContent('No records in 30 days');
  expect(claudeCode).toHaveTextContent('observed 2026-12-03T10:00:00.000Z');
});

it('lists CloudTrail as evidence for an action, apart from the AI sources', () => {
  jest.mocked(useKibana).mockReturnValue({
    services: { application: { getUrlForApp: jest.fn(() => '/x') } },
  } as unknown as ReturnType<typeof useKibana>);
  jest.mocked(useSessionsRead).mockReturnValue({} as ReturnType<typeof useSessionsRead>);
  jest.mocked(useSourceData).mockReturnValue({} as ReturnType<typeof useSourceData>);
  jest.mocked(useGetPackagesQuery).mockReturnValue({
    data: { items: [] },
  } as unknown as ReturnType<typeof useGetPackagesQuery>);

  render(<SourcesTab />);

  const evidence = screen.getByTestId('aiSecurityEvidenceSource-aws_cloudtrail');
  expect(evidence).toHaveTextContent('AWS CloudTrail');
  expect(evidence).toHaveTextContent('Mock data');
  expect(evidence).toHaveTextContent('5 S3 data events');
  expect(screen.queryByTestId('aiSecuritySource-aws_cloudtrail')).not.toBeInTheDocument();
});

it('gives each source a dot with words: green within 24 hours, amber for mock data, grey for older or none', () => {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600 * 1000).toISOString();
  jest.mocked(useKibana).mockReturnValue({
    services: { application: { getUrlForApp: jest.fn(() => '/x') } },
  } as unknown as ReturnType<typeof useKibana>);
  jest.mocked(useSessionsRead).mockReturnValue({
    data: {
      stats: {
        bySource: {
          claude_code: { sessions: 3, lastRecordAt: hoursAgo(3) },
          cursor: { sessions: 0, lastRecordAt: hoursAgo(30) },
          codex: { sessions: 2, mockOnly: true, lastRecordAt: hoursAgo(2) },
        },
      },
    },
  } as unknown as ReturnType<typeof useSessionsRead>);
  jest.mocked(useSourceData).mockReturnValue({} as ReturnType<typeof useSourceData>);
  jest.mocked(useGetPackagesQuery).mockReturnValue({
    data: { items: [] },
  } as unknown as ReturnType<typeof useGetPackagesQuery>);

  render(<SourcesTab />);

  const status = (source: string) =>
    within(screen.getByTestId(`aiSecuritySource-${source}`)).getByTestId('aiSecuritySourceStatus');
  expect(status('claude_code')).toHaveAttribute('data-status', 'success');
  expect(status('claude_code')).toHaveTextContent('In the last 24 hours');
  expect(status('cursor')).toHaveAttribute('data-status', 'subdued');
  expect(status('cursor')).toHaveTextContent('Not in the last 24 hours');
  expect(status('codex')).toHaveAttribute('data-status', 'warning');
  expect(status('codex')).toHaveTextContent('Mock data');
  expect(status('endpoint')).toHaveAttribute('data-status', 'subdued');
  expect(status('endpoint')).toHaveTextContent('No records in 30 days');
  expect(screen.queryByText(/collecting/i)).not.toBeInTheDocument();
});
