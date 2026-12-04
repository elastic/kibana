/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { useGetPackagesQuery } from '@kbn/fleet-plugin/public';
import { useKibana } from '../../../../common/lib/kibana';
import { useSessionsRead } from '../hooks/use_session_summaries';
import { useSourceData } from '../hooks/use_source_data';
import { SourcesTab } from './sources_tab';

jest.mock('@kbn/fleet-plugin/public', () => ({ useGetPackagesQuery: jest.fn() }));
jest.mock('../../../../common/lib/kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../hooks/use_session_summaries', () => ({ useSessionsRead: jest.fn() }));
jest.mock('../hooks/use_source_data', () => ({ useSourceData: jest.fn() }));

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
    data: { items: [{ name: 'endpoint' }, { name: 'claude_code' }, { name: 'cursor' }] },
  } as unknown as ReturnType<typeof useGetPackagesQuery>);

  render(<SourcesTab />);

  for (const [label, packageName] of [
    ['Elastic Defend', 'endpoint'],
    ['Claude Code', 'claude_code'],
    ['Cursor', 'cursor'],
  ]) {
    expect(screen.getByRole('link', { name: label })).toHaveAttribute(
      'href',
      `/s/test-space/app/integrations/detail/${packageName}/overview`
    );
  }
  expect(screen.getAllByRole('link')).toHaveLength(3);
  expect(screen.getAllByText('No records in 30 days').length).toBeGreaterThan(0);
});
