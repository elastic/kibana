/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { createTriggerFormValues, type TriggerFormValues } from '../../automation_form_values';
import { AlertTriggerEditor } from './alert_trigger_editor';

type AlertTrigger = Extract<TriggerFormValues, { kind: 'alert' }>;

jest.mock('../../../../../../data/rules/use_rule_catalog', () => ({
  useRuleCatalog: () => ({ data: [], isComplete: true }),
}));
jest.mock('../../../../../../data/rules/use_rule_types', () => ({
  useRuleTypes: () => ({
    data: [
      {
        id: 'apm.error_rate',
        name: 'Error count threshold',
        actionGroups: [{ id: 'threshold_met', name: 'Threshold met' }],
      },
      {
        id: 'metrics.alert.threshold',
        name: 'Metric threshold',
        actionGroups: [{ id: 'threshold_met', name: 'Threshold met' }],
      },
      {
        id: 'slo.rules.burnRate',
        name: 'SLO burn rate',
        actionGroups: [
          { id: 'slo.burnRate.alert', name: 'Critical' },
          { id: 'slo.burnRate.high', name: 'High' },
        ],
      },
    ],
    isError: false,
  }),
}));

const onChange = jest.fn();

const Editor = ({ initial = {} }: { initial?: Partial<AlertTrigger> }) => {
  const [trigger, setTrigger] = useState<AlertTrigger>({
    ...(createTriggerFormValues('alert') as AlertTrigger),
    ...initial,
  });
  return (
    <I18nProvider>
      <AlertTriggerEditor
        trigger={trigger}
        onChange={(next) => {
          onChange(next);
          setTrigger(next as AlertTrigger);
        }}
      />
    </I18nProvider>
  );
};

describe('AlertTriggerEditor', () => {
  beforeEach(() => onChange.mockClear());

  it('tags each rule type and action group option, not the picker', async () => {
    render(<Editor initial={{ ruleTypeIds: ['slo.rules.burnRate'] }} />);

    fireEvent.click(screen.getByTestId('automationAlertRuleTypes'));
    const ruleType = await screen.findByRole('option', { name: /SLO burn rate/ });
    expect(ruleType).toHaveAttribute('data-ebt-action', 'selectAutomationRuleType');
    expect(ruleType).toHaveAttribute('data-ebt-detail', 'slo.rules.burnRate');
    // The picker button reports opening the filter, not a selection.
    expect(screen.getByTestId('automationAlertRuleTypes')).toHaveAttribute(
      'data-ebt-action',
      'openAutomationTriggerFilter'
    );

    fireEvent.click(screen.getByTestId('automationAlertActionGroups'));
    const actionGroup = await screen.findByRole('option', { name: /Critical/ });
    expect(actionGroup).toHaveAttribute('data-ebt-action', 'selectAutomationActionGroup');
    expect(actionGroup).toHaveAttribute('data-ebt-detail', 'slo.burnRate.alert');
  });

  it('names an action group after every selected rule type that has it', async () => {
    render(<Editor initial={{ ruleTypeIds: ['apm.error_rate', 'metrics.alert.threshold'] }} />);

    fireEvent.click(screen.getByTestId('automationAlertActionGroups'));
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent(
      'Threshold met · Error count threshold and Metric threshold'
    );
  });

  it('offers the reason filter for SLO burn rate rules, with a tagged regex switch', async () => {
    render(<Editor initial={{ ruleTypeIds: ['slo.rules.burnRate'] }} />);

    expect(screen.getByTestId('automationAlertReason')).toBeEnabled();
    expect(screen.queryByTestId('automationAlertReasonUnsupported')).toBeNull();
    fireEvent.click(screen.getByTestId('automationAlertReason'));
    expect(await screen.findByTestId('automationAlertReasonRegex')).toHaveAttribute(
      'data-ebt-action',
      'toggleAutomationReasonRegex'
    );
  });

  it.each([
    ['no rule type', []],
    ['a rule type the reason filter does not support', ['apm.error_rate']],
  ])('disables the reason filter for %s and says why', (_name, ruleTypeIds) => {
    render(<Editor initial={{ ruleTypeIds }} />);

    expect(screen.getByTestId('automationAlertReason')).toBeDisabled();
    expect(screen.getByTestId('automationAlertReasonUnsupported')).toHaveTextContent(
      'Reason filters work for these rule types only: SLO burn rate.'
    );
  });

  it('keeps an unsupported reason filter editable, so it can be removed', () => {
    render(<Editor initial={{ ruleTypeIds: ['apm.error_rate'], messageFilter: '^CRITICAL:' }} />);

    expect(screen.getByTestId('automationAlertReason')).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The reason filter does not support the selected rule types.'
    );
  });
});
