/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ListPageTestProviders } from '../../test_utils/test_providers';
import { TabsProvider } from '../../application/tabs_context';
import { RulesListHeader } from './rules_list_header';

let mockPhase: 'initialLoad' | 'empty' | 'populated' | 'filtering' | 'filtered' = 'populated';
let mockAreAgentBuilderSkillsAvailable = true;
let mockAgentBuilderSkillsRequirements = {
  hasAgentBuilderCapability: true,
};

jest.mock('@kbn/content-list-provider', () => {
  const actual = jest.requireActual('@kbn/content-list-provider');
  return {
    ...actual,
    useContentListPhase: () => mockPhase,
  };
});

jest.mock('@kbn/core-di-browser', () => {
  const actual = jest.requireActual('@kbn/core-di-browser');
  return {
    ...actual,
    useService: (token: symbol) => {
      if (token === actual.CoreStart('docLinks')) {
        return {
          links: {
            alerting: {
              viewManageRules: 'https://docs.test/view-manage-rules',
            },
          },
        };
      }

      return {};
    },
  };
});

jest.mock('../../hooks/use_are_agent_builder_skills_available', () => ({
  useAreAgentBuilderSkillsAvailable: () => mockAreAgentBuilderSkillsAvailable,
  useAgentBuilderSkillsRequirements: () => mockAgentBuilderSkillsRequirements,
}));

const onCreateRule = jest.fn();
const onCreateEsqlRule = jest.fn();
const onCreateWithAgent = jest.fn();

const renderHeader = (props?: Partial<React.ComponentProps<typeof RulesListHeader>>) =>
  render(
    <ListPageTestProviders>
      <RulesListHeader
        canWrite={true}
        onCreateRule={onCreateRule}
        onCreateEsqlRule={onCreateEsqlRule}
        onCreateWithAgent={onCreateWithAgent}
        {...props}
      />
    </ListPageTestProviders>
  );

describe('RulesListHeader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPhase = 'populated';
    mockAreAgentBuilderSkillsAvailable = true;
    mockAgentBuilderSkillsRequirements = {
      hasAgentBuilderCapability: true,
    };
  });

  it('renders no tab strip when the host provides none', () => {
    renderHeader();

    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('hides the create menu in the true empty state', () => {
    mockPhase = 'empty';
    renderHeader();

    expect(screen.queryByTestId('createRuleButton')).not.toBeInTheDocument();
  });

  it('renders host-provided tabs', async () => {
    const hostTabs = [
      {
        id: 'v2Rules',
        label: 'V2 rules',
        isSelected: true,
        href: '/obs/rules/v2',
        'data-test-subj': 'v2RulesTab',
      },
      {
        id: 'v1Rules',
        label: 'V1 rules',
        isSelected: false,
        href: '/obs/rules/v1',
        'data-test-subj': 'v1RulesTab',
      },
    ];

    render(
      <ListPageTestProviders>
        <TabsProvider tabs={hostTabs}>
          <RulesListHeader
            canWrite={true}
            onCreateRule={onCreateRule}
            onCreateEsqlRule={onCreateEsqlRule}
            onCreateWithAgent={onCreateWithAgent}
          />
        </TabsProvider>
      </ListPageTestProviders>
    );

    expect(await screen.findByTestId('v2RulesTab')).toHaveAttribute('href', '/obs/rules/v2');
    expect(await screen.findByTestId('v1RulesTab')).toHaveAttribute('href', '/obs/rules/v1');
    expect(screen.getByTestId('v2RulesTab')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('v1RulesTab')).toHaveAttribute('aria-selected', 'false');
  });
});
