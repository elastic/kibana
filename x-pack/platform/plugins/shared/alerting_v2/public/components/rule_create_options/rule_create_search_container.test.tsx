/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { Container } from 'inversify';
import { Context } from '@kbn/core-di-browser';
import { I18nProvider } from '@kbn/i18n-react';
import type { UseRuleCreateSearchOptions } from '../../hooks/use_rule_create_search';
import { UserCapabilities } from '../../services/user_capabilities';
import type { RuleCreateSearchProps } from '../rule_create_search';
import { RuleCreateSearchContainer } from './rule_create_search_container';

let mockUnifiedRuleCreationEnabled = true;

jest.mock('../../hooks/use_unified_rule_creation_enabled', () => ({
  useUnifiedRuleCreationEnabled: () => mockUnifiedRuleCreationEnabled,
}));

const mockRuleCreateSearch: RuleCreateSearchProps = { sections: {}, onQueryChange: jest.fn() };
const mockUseRuleCreateSearch = jest.fn(
  (_options: UseRuleCreateSearchOptions) => mockRuleCreateSearch
);

jest.mock('../../hooks/use_rule_create_search', () => ({
  useRuleCreateSearch: (options: UseRuleCreateSearchOptions) => mockUseRuleCreateSearch(options),
}));

describe('RuleCreateSearchContainer', () => {
  const onClose = jest.fn();
  const onCreateEsqlRule = jest.fn();
  const onCreateThresholdRule = jest.fn();
  const onBuildSequence = jest.fn();
  const onSelectTemplate = jest.fn();
  const canWrite = jest.fn();

  const renderContainer = () => {
    const container = new Container();
    container.bind(UserCapabilities).toConstantValue({ canWrite } as never);

    return render(
      <Context.Provider value={container}>
        <I18nProvider>
          <RuleCreateSearchContainer
            onClose={onClose}
            onCreateEsqlRule={onCreateEsqlRule}
            onCreateThresholdRule={onCreateThresholdRule}
            onBuildSequence={onBuildSequence}
            onSelectTemplate={onSelectTemplate}
          />
        </I18nProvider>
      </Context.Provider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUnifiedRuleCreationEnabled = true;
    canWrite.mockReturnValue(true);
  });

  it('forwards the handlers to the search hook', () => {
    renderContainer();

    expect(mockUseRuleCreateSearch).toHaveBeenCalledWith({
      onClose,
      onCreateEsqlRule,
      onCreateThresholdRule,
      onBuildSequence,
      onSelectTemplate,
    });
  });

  it('renders the search above the builder shortcuts', () => {
    renderContainer();

    const searchInput = screen.getByTestId('ruleCreateSearchInput');
    expect(
      searchInput.compareDocumentPosition(screen.getByTestId('ruleCreateSearchOptionsPanel'))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('runs the matching handler from each shortcut', () => {
    renderContainer();

    fireEvent.click(screen.getByTestId('ruleCreateShortcutThreshold'));
    fireEvent.click(screen.getByTestId('ruleCreateShortcutSequence'));
    fireEvent.click(screen.getByTestId('ruleCreateShortcutEsql'));

    expect(onCreateThresholdRule).toHaveBeenCalledTimes(1);
    expect(onBuildSequence).toHaveBeenCalledTimes(1);
    expect(onCreateEsqlRule).toHaveBeenCalledTimes(1);
  });

  it('checks the write privilege on rules', () => {
    renderContainer();

    expect(canWrite).toHaveBeenCalledWith('rules');
  });

  it('keeps the search but hides the shortcuts without write privilege', () => {
    canWrite.mockReturnValue(false);

    renderContainer();

    expect(screen.getByTestId('ruleCreateSearchInput')).toBeInTheDocument();
    expect(screen.queryByTestId('ruleCreateSearchOptionsPanel')).not.toBeInTheDocument();
  });

  it('renders nothing while the unified rule creation flag is off', () => {
    mockUnifiedRuleCreationEnabled = false;

    const { container } = renderContainer();

    expect(container).toBeEmptyDOMElement();
  });
});
