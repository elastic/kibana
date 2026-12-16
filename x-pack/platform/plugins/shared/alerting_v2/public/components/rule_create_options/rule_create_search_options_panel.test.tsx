/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import {
  RuleCreateSearchOptionsPanel,
  type RuleCreateSearchOptionsPanelProps,
} from './rule_create_search_options_panel';

const onCreateEsqlRule = jest.fn();
const onCreateThresholdRule = jest.fn();
const onBuildSequence = jest.fn();

const renderPanel = (props: Partial<RuleCreateSearchOptionsPanelProps> = {}) =>
  render(
    <I18nProvider>
      <RuleCreateSearchOptionsPanel
        onCreateEsqlRule={onCreateEsqlRule}
        onCreateThresholdRule={onCreateThresholdRule}
        onBuildSequence={onBuildSequence}
        {...props}
      />
    </I18nProvider>
  );

describe('RuleCreateSearchOptionsPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the builder shortcuts and the ES|QL link', () => {
    renderPanel();

    expect(screen.getByTestId('ruleCreateShortcutThreshold')).toHaveTextContent(
      'Monitor a threshold'
    );
    expect(screen.getByTestId('ruleCreateShortcutSequence')).toHaveTextContent('Build a sequence');
    expect(screen.getByTestId('ruleCreateShortcutEsql')).toHaveTextContent('Write ES|QL query');
  });

  it('does not render the AI Agent card', () => {
    renderPanel();

    expect(screen.queryByTestId('createWithAgentCard')).not.toBeInTheDocument();
  });

  it('renders nothing without write privilege', () => {
    renderPanel({ canWrite: false });

    expect(screen.queryByTestId('ruleCreateSearchOptionsPanel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ruleCreateShortcutThreshold')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ruleCreateShortcutEsql')).not.toBeInTheDocument();
  });

  it('runs the matching handler for each shortcut', () => {
    renderPanel();

    fireEvent.click(screen.getByTestId('ruleCreateShortcutThreshold'));
    fireEvent.click(screen.getByTestId('ruleCreateShortcutSequence'));
    fireEvent.click(screen.getByTestId('ruleCreateShortcutEsql'));

    expect(onCreateThresholdRule).toHaveBeenCalledTimes(1);
    expect(onBuildSequence).toHaveBeenCalledTimes(1);
    expect(onCreateEsqlRule).toHaveBeenCalledTimes(1);
  });

  it('hides the sequence shortcut when no sequence handler is provided', () => {
    renderPanel({ onBuildSequence: undefined });

    expect(screen.queryByTestId('ruleCreateShortcutSequence')).not.toBeInTheDocument();
    expect(screen.getByTestId('ruleCreateShortcutThreshold')).toBeInTheDocument();
  });

  it('hides the threshold shortcut when no threshold handler is provided', () => {
    renderPanel({ onCreateThresholdRule: undefined });

    expect(screen.queryByTestId('ruleCreateShortcutThreshold')).not.toBeInTheDocument();
    expect(screen.getByTestId('ruleCreateShortcutSequence')).toBeInTheDocument();
  });

  it('keeps the ES|QL link when no builder handlers are provided', () => {
    renderPanel({ onCreateThresholdRule: undefined, onBuildSequence: undefined });

    expect(screen.queryByTestId('ruleCreateShortcutThreshold')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ruleCreateShortcutSequence')).not.toBeInTheDocument();
    expect(screen.getByTestId('ruleCreateShortcutEsql')).toBeInTheDocument();
  });
});
