/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { KnowledgeIndicator } from '@kbn/nightshift-ai';
import { KnowledgeIndicatorActionsCell } from './knowledge_indicator_actions_cell';

let mockDiscoveryCreatesRules = true;
const mockPromoteQuery = jest.fn();

jest.mock('../../../../../data/maintenance/use_significant_events_maintenance', () => ({
  useBlocksNewActivity: () => ({ blocksActivity: false, activityBlockTooltip: undefined }),
  useDiscoveryCreatesRules: () => mockDiscoveryCreatesRules,
}));

jest.mock('../../hooks/use_knowledge_indicator_actions', () => ({
  ...jest.requireActual('../../hooks/use_knowledge_indicator_actions'),
  useKnowledgeIndicatorActions: () => ({
    excludeFeature: jest.fn(),
    restoreFeature: jest.fn(),
    promoteQuery: mockPromoteQuery,
    setDurability: jest.fn(),
    isMutating: false,
  }),
}));

const QUERY: KnowledgeIndicator = {
  kind: 'query',
  query: { id: 'q-1', title: 'Errors', esql: { query: 'FROM logs' }, description: '' },
  rule: { backed: false, id: 'q-1' },
  source_id: 'source-1',
};

const openMenu = () => {
  render(
    <I18nProvider>
      <KnowledgeIndicatorActionsCell knowledgeIndicator={QUERY} onDeleteRequest={jest.fn()} />
    </I18nProvider>
  );
  fireEvent.click(screen.getByTestId('significantEventsAppKnowledgeIndicatorActionsCellButton'));
};

describe('KnowledgeIndicatorActionsCell', () => {
  afterEach(() => {
    mockDiscoveryCreatesRules = true;
    mockPromoteQuery.mockClear();
  });

  it('offers to promote a query while Discovery turns it into a rule', () => {
    openMenu();

    expect(screen.getByText('Promote')).toBeInTheDocument();
    expect(screen.queryByText('Watch')).not.toBeInTheDocument();
  });

  it('offers to watch a query once Discovery creates no rules in the space', () => {
    mockDiscoveryCreatesRules = false;
    openMenu();

    fireEvent.click(screen.getByText('Watch'));

    expect(screen.queryByText('Promote')).not.toBeInTheDocument();
    expect(mockPromoteQuery).toHaveBeenCalledWith('q-1');
  });
});
