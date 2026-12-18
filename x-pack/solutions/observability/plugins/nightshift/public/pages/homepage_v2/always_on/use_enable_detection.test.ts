/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { toSourceDrafts, useEnableDetection } from './use_enable_detection';

const mutate = jest.fn();
const logsRecommendation = {
  id: 'logs',
  title: 'All logs',
  description: 'Logs',
  tags: ['logs'],
  esql: 'FROM logs*',
};

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: { application: { capabilities: { nightshift: { manage: true, configure: true } } } },
  }),
}));
jest.mock('@kbn/nightshift-shared', () => ({
  getNightshiftCapabilities: () => ({ canManageAndConfigure: true }),
}));
jest.mock('../../../data/sources/use_fetch_sources', () => ({
  useFetchSources: () => ({ data: undefined, isError: true, isInitialLoading: false }),
}));
jest.mock('../../../data/sources/use_recommended_sources', () => ({
  useRecommendedSources: () => ({ data: [logsRecommendation], isInitialLoading: false }),
}));
jest.mock('../../../data/sources/use_create_sources', () => ({
  useCreateSources: () => ({ mutate, isLoading: false }),
}));
jest.mock('../../../data/maintenance/use_significant_events_maintenance', () => ({
  useBlocksNewActivity: () => ({ isBlocked: false, activityBlockTooltip: undefined }),
}));

describe('toSourceDrafts', () => {
  it('creates every recommended source enabled, dropping a blank description', () => {
    expect(
      toSourceDrafts([
        logsRecommendation,
        { id: 'traces', title: 'Traces', description: ' ', tags: [], esql: 'FROM traces*' },
      ])
    ).toEqual([
      {
        draftId: 'logs',
        title: 'All logs',
        description: 'Logs',
        tags: ['logs'],
        esql: 'FROM logs*',
        enabled: true,
      },
      {
        draftId: 'traces',
        title: 'Traces',
        description: undefined,
        tags: [],
        esql: 'FROM traces*',
        enabled: true,
      },
    ]);
  });
});

describe('useEnableDetection', () => {
  it('does not create sources when the current sources failed to load', () => {
    const { result } = renderHook(() => useEnableDetection('no permission'));

    result.current.enable();

    expect(result.current.disabledReason).toBeDefined();
    expect(mutate).not.toHaveBeenCalled();
  });
});
