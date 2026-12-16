/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { EuiFlyoutProps } from '@elastic/eui';
import type { UseRuleCreateSearchOptions } from '../../hooks/use_rule_create_search';
import type { RuleCreateSearchProps } from '../rule_create_search';
import { RuleCreateOptionsFlyout } from './rule_create_options_flyout';
import { applyRuleBuilderRegistrations } from '../../rule_builder_registration';

type CapturedFlyoutOnClose = EuiFlyoutProps['onClose'];

let latestFlyoutOnClose: CapturedFlyoutOnClose | undefined;
let latestFlyoutMenuProps: EuiFlyoutProps['flyoutMenuProps'];

jest.mock('@elastic/eui', () => {
  const ReactActual = jest.requireActual('react') as typeof import('react');
  const actual = jest.requireActual('@elastic/eui') as typeof import('@elastic/eui');
  const EuiFlyoutActual = actual.EuiFlyout;
  return {
    ...actual,
    EuiFlyout: ReactActual.forwardRef<HTMLElement, React.ComponentProps<typeof EuiFlyoutActual>>(
      (props, ref) => {
        latestFlyoutOnClose = props.onClose as CapturedFlyoutOnClose;
        latestFlyoutMenuProps = props.flyoutMenuProps;
        return ReactActual.createElement(EuiFlyoutActual, { ...props, ref });
      }
    ),
  };
});

let mockAreAgentBuilderSkillsAvailable = true;
let mockAgentBuilderSkillsRequirements = {
  hasAgentBuilderCapability: true,
};

jest.mock('../../hooks/use_are_agent_builder_skills_available', () => ({
  useAreAgentBuilderSkillsAvailable: () => mockAreAgentBuilderSkillsAvailable,
  useAgentBuilderSkillsRequirements: () => mockAgentBuilderSkillsRequirements,
}));

let mockCanWrite = true;
let mockUnifiedRuleCreationEnabled = true;

jest.mock('../../hooks/use_unified_rule_creation_enabled', () => ({
  useUnifiedRuleCreationEnabled: () => mockUnifiedRuleCreationEnabled,
}));

jest.mock('@kbn/core-di-browser', () => ({
  ...jest.requireActual('@kbn/core-di-browser'),
  useService: () => ({ canWrite: () => mockCanWrite }),
}));

let mockRuleCreateSearch: RuleCreateSearchProps = { sections: {}, onQueryChange: jest.fn() };
const mockUseRuleCreateSearch = jest.fn(
  (_options: UseRuleCreateSearchOptions) => mockRuleCreateSearch
);

jest.mock('../../hooks/use_rule_create_search', () => ({
  useRuleCreateSearch: (options: UseRuleCreateSearchOptions) => mockUseRuleCreateSearch(options),
}));

const onClose = jest.fn();
const onCreateEsqlRule = jest.fn();
const onCreateWithAgent = jest.fn();
const onCreateBuilderRule = jest.fn();
const onSelectTemplate = jest.fn();

const renderFlyout = () =>
  render(
    <I18nProvider>
      <RuleCreateOptionsFlyout
        onClose={onClose}
        onCreateEsqlRule={onCreateEsqlRule}
        onCreateWithAgent={onCreateWithAgent}
        onCreateBuilderRule={onCreateBuilderRule}
      />
    </I18nProvider>
  );

describe('RuleCreateOptionsFlyout', () => {
  beforeAll(async () => {
    await applyRuleBuilderRegistrations();
  });

  beforeEach(() => {
    latestFlyoutOnClose = undefined;
    latestFlyoutMenuProps = undefined;
    jest.clearAllMocks();
    mockCanWrite = true;
    mockUnifiedRuleCreationEnabled = true;
    mockAreAgentBuilderSkillsAvailable = true;
    mockAgentBuilderSkillsRequirements = {
      hasAgentBuilderCapability: true,
    };
  });

  it('renders the flyout with create rule options', () => {
    renderFlyout();

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Create rule' })).toBeInTheDocument();
    expect(screen.getByTestId('ruleCreateOptionsFlyoutUniversalBadge')).toHaveTextContent(
      'Universal'
    );
    expect(screen.getByText('ES|QL rule')).toBeInTheDocument();
    expect(screen.getByText('With AI Agent')).toBeInTheDocument();
    expect(screen.getByText('Threshold rule')).toBeInTheDocument();
    expect(screen.queryByText(/welcome to the new alerting experience/i)).not.toBeInTheDocument();
  });

  it('does not render the search unless showSearch is set', () => {
    renderFlyout();

    expect(screen.queryByTestId('ruleCreateSearchInput')).not.toBeInTheDocument();
  });

  describe('with showSearch', () => {
    const onBuildSequence = jest.fn();

    const renderFlyoutWithSearch = () =>
      render(
        <I18nProvider>
          <RuleCreateOptionsFlyout
            onClose={onClose}
            onCreateEsqlRule={onCreateEsqlRule}
            onCreateWithAgent={onCreateWithAgent}
            onCreateBuilderRule={onCreateBuilderRule}
            onBuildSequence={onBuildSequence}
            onSelectTemplate={onSelectTemplate}
            showSearch
          />
        </I18nProvider>
      );

    beforeEach(() => {
      mockUseRuleCreateSearch.mockClear();
      mockRuleCreateSearch = { sections: {}, onQueryChange: jest.fn() };
    });

    it('renders the search above the builder shortcuts', () => {
      renderFlyoutWithSearch();

      const searchInput = screen.getByTestId('ruleCreateSearchInput');
      expect(
        searchInput.compareDocumentPosition(screen.getByTestId('ruleCreateSearchOptionsPanel'))
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('replaces the option cards, including the AI Agent card, with the builder shortcuts', () => {
      renderFlyoutWithSearch();

      expect(screen.getByTestId('ruleCreateShortcutThreshold')).toBeInTheDocument();
      expect(screen.getByTestId('ruleCreateShortcutSequence')).toBeInTheDocument();
      expect(screen.getByTestId('ruleCreateShortcutEsql')).toBeInTheDocument();
      expect(screen.queryByTestId('createWithAgentCard')).not.toBeInTheDocument();
      expect(screen.queryByTestId('createEsqlRuleCard')).not.toBeInTheDocument();
    });

    it('runs the flyout handlers from the shortcuts', () => {
      renderFlyoutWithSearch();

      fireEvent.click(screen.getByTestId('ruleCreateShortcutThreshold'));
      fireEvent.click(screen.getByTestId('ruleCreateShortcutSequence'));
      fireEvent.click(screen.getByTestId('ruleCreateShortcutEsql'));

      expect(onCreateBuilderRule).toHaveBeenCalledWith('threshold');
      expect(onBuildSequence).toHaveBeenCalledTimes(1);
      expect(onCreateEsqlRule).toHaveBeenCalledTimes(1);
    });

    it('hides the shortcuts without write privilege', () => {
      mockCanWrite = false;

      renderFlyoutWithSearch();

      expect(screen.getByTestId('ruleCreateSearchInput')).toBeInTheDocument();
      expect(screen.queryByTestId('ruleCreateSearchOptionsPanel')).not.toBeInTheDocument();
    });

    it('forwards the flyout handlers to the search', () => {
      renderFlyoutWithSearch();

      expect(mockUseRuleCreateSearch).toHaveBeenCalledWith({
        onClose,
        onCreateEsqlRule,
        onCreateThresholdRule: expect.any(Function),
        onBuildSequence,
        onSelectTemplate,
      });
    });

    it('routes the search threshold option to the registered builder', () => {
      renderFlyoutWithSearch();

      mockUseRuleCreateSearch.mock.calls[0][0].onCreateThresholdRule?.();

      expect(onCreateBuilderRule).toHaveBeenCalledWith('threshold');
    });

    it('shows the title in the body and drops the custom header', () => {
      renderFlyoutWithSearch();

      expect(screen.getByRole('heading', { level: 2, name: 'Create rule' })).toBeInTheDocument();
      expect(screen.queryByTestId('ruleCreateOptionsFlyoutUniversalBadge')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ruleCreateOptionsFlyoutCloseButton')).not.toBeInTheDocument();
    });

    it('lets the EUI menu own maximize', () => {
      renderFlyoutWithSearch();

      expect(latestFlyoutMenuProps).toEqual({ showMaximizeButton: true });
    });

    it('names the stacked session and keeps maximize in the EUI menu', () => {
      render(
        <I18nProvider>
          <RuleCreateOptionsFlyout
            historyKey={Symbol('rulesListCreateRule')}
            onClose={onClose}
            onCreateEsqlRule={onCreateEsqlRule}
            onCreateWithAgent={onCreateWithAgent}
            onCreateBuilderRule={onCreateBuilderRule}
            showSearch
          />
        </I18nProvider>
      );

      expect(latestFlyoutMenuProps).toEqual({ title: 'Create rule', showMaximizeButton: true });
    });

    it('keeps the custom header, without maximize, while the unified rule creation flag is off', () => {
      mockUnifiedRuleCreationEnabled = false;

      renderFlyoutWithSearch();

      expect(screen.getByTestId('ruleCreateOptionsFlyoutUniversalBadge')).toBeInTheDocument();
      expect(screen.getByTestId('ruleCreateOptionsFlyoutCloseButton')).toBeInTheDocument();
      expect(latestFlyoutMenuProps).toBeUndefined();
    });

    it('renders the option cards while the unified rule creation flag is off', () => {
      mockUnifiedRuleCreationEnabled = false;

      renderFlyoutWithSearch();

      expect(screen.queryByTestId('ruleCreateSearchInput')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ruleCreateSearchOptionsPanel')).not.toBeInTheDocument();
      expect(screen.getByText('ES|QL rule')).toBeInTheDocument();
      expect(screen.getByTestId('createWithAgentCard')).toBeInTheDocument();
    });
  });

  it('shows the Create rule title and closes from the header when stacked', () => {
    render(
      <I18nProvider>
        <RuleCreateOptionsFlyout
          historyKey={Symbol('rulesListCreateRule')}
          retainOnCascade
          onClose={onClose}
          onCreateEsqlRule={onCreateEsqlRule}
          onCreateWithAgent={onCreateWithAgent}
          onCreateBuilderRule={onCreateBuilderRule}
        />
      </I18nProvider>
    );

    expect(screen.getByRole('heading', { level: 2, name: 'Create rule' })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ruleCreateOptionsFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
  });

  it('calls onClose when the close button is clicked', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('ruleCreateOptionsFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not dismiss when EUI cascade-closes a stacked session the form is still using', () => {
    render(
      <I18nProvider>
        <RuleCreateOptionsFlyout
          historyKey={Symbol('rulesListCreateRule')}
          retainOnCascade
          onClose={onClose}
          onCreateEsqlRule={onCreateEsqlRule}
          onCreateWithAgent={onCreateWithAgent}
          onCreateBuilderRule={onCreateBuilderRule}
        />
      </I18nProvider>
    );

    act(() => {
      latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-cascade' });
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
  });

  it('dismisses a stacked picker when a cascade is not from the open form', () => {
    render(
      <I18nProvider>
        <RuleCreateOptionsFlyout
          historyKey={Symbol('rulesListCreateRule')}
          onClose={onClose}
          onCreateEsqlRule={onCreateEsqlRule}
          onCreateWithAgent={onCreateWithAgent}
          onCreateBuilderRule={onCreateBuilderRule}
        />
      </I18nProvider>
    );

    act(() => {
      latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-cascade' });
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onCreateEsqlRule when the ES|QL option is selected', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('createEsqlRuleCard'));

    expect(onCreateEsqlRule).toHaveBeenCalledTimes(1);
  });

  it('calls onCreateWithAgent when the AI Agent option is selected', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('createWithAgentCard'));

    expect(onCreateWithAgent).toHaveBeenCalledTimes(1);
  });

  it('renders the builder divider before the Threshold rule option', () => {
    renderFlyout();

    expect(screen.getByText('or start from a builder')).toBeInTheDocument();
    expect(screen.queryByText('Start from a rule builder')).not.toBeInTheDocument();
  });

  it('calls onCreateBuilderRule when the Threshold rule option is selected', () => {
    renderFlyout();

    fireEvent.click(screen.getByRole('button', { name: /threshold rule/i }));

    expect(onCreateBuilderRule).toHaveBeenCalledWith('threshold');
  });

  it('renders the AI Agent option disabled and does not fire onCreateWithAgent when agent builder is unavailable', () => {
    mockAreAgentBuilderSkillsAvailable = false;
    mockAgentBuilderSkillsRequirements = {
      hasAgentBuilderCapability: false,
    };
    render(
      <I18nProvider>
        <RuleCreateOptionsFlyout
          onClose={onClose}
          onCreateEsqlRule={onCreateEsqlRule}
          onCreateWithAgent={onCreateWithAgent}
          onCreateBuilderRule={onCreateBuilderRule}
        />
      </I18nProvider>
    );

    const agentCard = screen.getByTestId('createWithAgentCard');
    expect(agentCard).toBeInTheDocument();
    // Kept focusable (aria-disabled) rather than natively disabled so the tooltip stays reachable.
    expect(agentCard).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(screen.getByTestId('createWithAgentCard'));
    expect(onCreateWithAgent).not.toHaveBeenCalled();
  });
});
