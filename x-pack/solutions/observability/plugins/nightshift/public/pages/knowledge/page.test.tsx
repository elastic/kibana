/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Route, Router } from '@kbn/shared-ux-router';
import { useKibana } from '../../hooks/use_kibana';
import { useKnowledgeTabsAvailability } from './hooks/use_knowledge_tabs_availability';
import { getDefaultKnowledgeTab, type KnowledgeTabsAvailability } from './knowledge_tabs';
import { KnowledgePage } from './page';

jest.mock('../../hooks/use_kibana');
jest.mock('./hooks/use_knowledge_tabs_availability');
const mockAppHeader = jest.fn();
jest.mock('../../components/app_header', () => ({
  NightshiftAppHeader: (props: unknown) => {
    mockAppHeader(props);
    return <div data-test-subj="knowledgeHeader" />;
  },
}));
const mockAgentConnectors = jest.fn();
jest.mock('../../data/sandbox_connectors/use_agent_connectors', () => ({
  useAgentConnectors: () => mockAgentConnectors(),
}));
jest.mock('../../components/entities/sandbox_connector/add_connector_flyout', () => ({
  AddConnectorFlyout: ({ onClose }: { onClose: () => void }) => (
    <button data-test-subj="addConnectorFlyoutStub" onClick={onClose} />
  ),
}));
jest.mock('./wiki/tab', () => ({
  WikiTab: () => <div data-test-subj="wikiTab" />,
}));
jest.mock('./memory/tab', () => ({
  MemoryTab: () => <div data-test-subj="memoryTab" />,
}));
jest.mock('./decision_trees/tab', () => ({
  DecisionTreesTab: () => <div data-test-subj="decisionTreesTab" />,
}));
jest.mock('./knowledge_indicators/tab', () => ({
  KnowledgeIndicatorsTab: () => <div data-test-subj="knowledgeIndicatorsTab" />,
}));

const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;
const mockUseKnowledgeTabsAvailability = useKnowledgeTabsAvailability as jest.MockedFunction<
  typeof useKnowledgeTabsAvailability
>;

const settledOff = { isEnabled: false, isLoading: false };
const knowledgeIndicatorsEnabled = { isEnabled: true, isLoading: false };

const renderPage = (path: string, initialAvailability: KnowledgeTabsAvailability) => {
  let availability = initialAvailability;
  mockUseKnowledgeTabsAvailability.mockImplementation(() => availability);
  const history = createMemoryHistory({ initialEntries: [path] });
  const result = render(
    <Router history={history}>
      <Route path="/knowledge/:tab?">
        <KnowledgePage />
      </Route>
    </Router>
  );

  return {
    ...result,
    history,
    setAvailability: (next: KnowledgeTabsAvailability) => {
      availability = next;
      result.rerender(
        <Router history={history}>
          <Route path="/knowledge/:tab?">
            <KnowledgePage />
          </Route>
        </Router>
      );
    },
  };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAgentConnectors.mockReturnValue({ hasConnectorsAllPrivileges: true, canEditAgent: true });
  mockUseKibana.mockReturnValue({
    services: {
      application: {
        getUrlForApp: (_appId: string, { path }: { path: string }) => `/app/nightshift${path}`,
      },
    },
  } as unknown as ReturnType<typeof useKibana>);
});

it('renders an enabled deep link without waiting for unrelated gates', async () => {
  renderPage('/knowledge/memory', {
    knowledge_indicators: knowledgeIndicatorsEnabled,
    wiki: { isEnabled: false, isLoading: true },
    memory: { isEnabled: true, isLoading: false },
    decision_trees: { isEnabled: false, isLoading: true },
  });

  expect(await screen.findByTestId('memoryTab')).toBeInTheDocument();
  expect(screen.queryByTestId('nightshiftKnowledgePageLoading')).not.toBeInTheDocument();
});

it('sends the old Ownership tab to Teams', async () => {
  const { history } = renderPage('/knowledge/ownership', {
    knowledge_indicators: knowledgeIndicatorsEnabled,
    wiki: { isEnabled: true, isLoading: false },
    memory: settledOff,
    decision_trees: settledOff,
  });

  expect(history.location.pathname).toBe('/teams');
});

it('marks only the Decision Trees tab with the developer mode badge', async () => {
  renderPage('/knowledge/decision_trees', {
    knowledge_indicators: knowledgeIndicatorsEnabled,
    wiki: settledOff,
    memory: { isEnabled: true, isLoading: false },
    decision_trees: { isEnabled: true, isLoading: false },
  });

  expect(await screen.findByTestId('decisionTreesTab')).toBeInTheDocument();
  // The tabs are in the page section, not the header.
  expect(mockAppHeader.mock.lastCall[0].tabs).toBeUndefined();
  const tabIds = ['knowledge_indicators', 'memory', 'decision_trees'];
  tabIds.forEach((id) =>
    expect(screen.getByTestId(`nightshiftKnowledgeTab-${id}`)).toBeInTheDocument()
  );
  expect(
    screen
      .getByTestId('nightshiftKnowledgeTab-decision_trees')
      .querySelector('[data-euiicon-type="code"]')
  ).not.toBeNull();
  expect(
    screen.getByTestId('nightshiftKnowledgeTab-memory').querySelector('[data-euiicon-type="code"]')
  ).toBeNull();
  expect(screen.getByTestId('nightshiftKnowledgeTab-decision_trees')).toHaveAttribute(
    'aria-selected',
    'true'
  );
});

describe('header', () => {
  const wikiOn = {
    knowledge_indicators: knowledgeIndicatorsEnabled,
    wiki: { isEnabled: true, isLoading: false },
    memory: settledOff,
    decision_trees: settledOff,
  };

  it('has "Connect a source" as the primary action and no Sources button', async () => {
    renderPage('/knowledge/wiki', wikiOn);
    await screen.findByTestId('wikiTab');

    const props = mockAppHeader.mock.lastCall[0];
    expect(props.primaryAction).toEqual(
      expect.objectContaining({ id: 'nightshiftKnowledgeConnectSource', iconType: 'plus' })
    );
    expect(props.primaryAction.label).toBe('Connect a source');
    expect(props.onSourcesClick).toBeUndefined();
    expect(props.sourcesHref).toBeUndefined();
  });

  it('opens the add connector flyout in place and closes it again', async () => {
    const { history } = renderPage('/knowledge/wiki', wikiOn);
    await screen.findByTestId('wikiTab');
    expect(screen.queryByTestId('addConnectorFlyoutStub')).not.toBeInTheDocument();

    act(() => mockAppHeader.mock.lastCall[0].primaryAction.onClick());

    const flyout = await screen.findByTestId('addConnectorFlyoutStub');
    expect(history.location.pathname).toBe('/knowledge/wiki');
    fireEvent.click(flyout);
    expect(screen.queryByTestId('addConnectorFlyoutStub')).not.toBeInTheDocument();
  });

  it('offers no "Connect a source" without permission to add connectors', async () => {
    mockAgentConnectors.mockReturnValue({ hasConnectorsAllPrivileges: false, canEditAgent: true });
    renderPage('/knowledge/wiki', wikiOn);
    await screen.findByTestId('wikiTab');

    expect(mockAppHeader.mock.lastCall[0].primaryAction).toBeUndefined();
  });
});

it('redirects a Decision Trees deep link when the tab is hidden', async () => {
  const { history } = renderPage('/knowledge/decision_trees', {
    knowledge_indicators: knowledgeIndicatorsEnabled,
    wiki: settledOff,
    memory: settledOff,
    decision_trees: settledOff,
  });

  expect(history.location.pathname).toBe('/knowledge/knowledge_indicators');
  expect(await screen.findByTestId('knowledgeIndicatorsTab')).toBeInTheDocument();
});

it('opens Knowledge Indicators immediately for a disabled deep link', async () => {
  const page = renderPage('/knowledge/memory', {
    knowledge_indicators: knowledgeIndicatorsEnabled,
    wiki: { isEnabled: false, isLoading: true },
    memory: settledOff,
    decision_trees: settledOff,
  });

  expect(page.history.location.pathname).toBe('/knowledge/knowledge_indicators');
  expect(await screen.findByTestId('knowledgeIndicatorsTab')).toBeInTheDocument();

  page.setAvailability({
    knowledge_indicators: knowledgeIndicatorsEnabled,
    wiki: { isEnabled: true, isLoading: false },
    memory: settledOff,
    decision_trees: settledOff,
  });

  expect(page.history.location.pathname).toBe('/knowledge/knowledge_indicators');
  expect(screen.getByTestId('knowledgeIndicatorsTab')).toBeInTheDocument();
});

it('defaults to Knowledge Indicators while optional tabs are loading', async () => {
  const { history } = renderPage('/knowledge', {
    knowledge_indicators: knowledgeIndicatorsEnabled,
    wiki: { isEnabled: false, isLoading: true },
    memory: { isEnabled: false, isLoading: true },
    decision_trees: { isEnabled: false, isLoading: true },
  });

  expect(history.location.pathname).toBe('/knowledge/knowledge_indicators');
  expect(await screen.findByTestId('knowledgeIndicatorsTab')).toBeInTheDocument();
});

describe('getDefaultKnowledgeTab', () => {
  it('selects Knowledge Indicators before optional gates', () => {
    expect(
      getDefaultKnowledgeTab({
        knowledge_indicators: knowledgeIndicatorsEnabled,
        wiki: { isEnabled: false, isLoading: true },
        memory: { isEnabled: true, isLoading: false },
        decision_trees: settledOff,
      })
    ).toBe('knowledge_indicators');
  });

  it('waits for an earlier loading tab when Knowledge Indicators is disabled', () => {
    expect(
      getDefaultKnowledgeTab({
        knowledge_indicators: settledOff,
        wiki: { isEnabled: false, isLoading: true },
        memory: { isEnabled: true, isLoading: false },
        decision_trees: settledOff,
      })
    ).toBe('loading');
  });

  it('returns no default when every tab is disabled', () => {
    expect(
      getDefaultKnowledgeTab({
        knowledge_indicators: settledOff,
        wiki: settledOff,
        memory: settledOff,
        decision_trees: settledOff,
      })
    ).toBeUndefined();
  });
});
