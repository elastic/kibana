/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { AutomationTriggerSection } from './trigger_section';
import type { TriggerFormValues } from '../automation_form_values';
import { toPresetSchedule } from '../automation_form_values';

const defaultCatalog = {
  data: [
    { name: 'CPU usage high', tags: ['infra', 'prod'], family: 'classic' },
    { name: 'Disk full', tags: ['storage', 'prod'], family: 'classic' },
    { name: 'Memory pressure', tags: ['infra'], family: 'classic' },
  ],
  isError: false,
  isComplete: true,
};
jest.mock('../../../hooks/use_global_limit', () => ({
  useGlobalLimit: () => ({ isReached: false }),
}));
const mockUseRuleCatalog = jest.fn();
jest.mock('../../../../../data/rules/use_rule_types', () => ({
  useRuleTypes: () => ({ data: [] }),
}));
jest.mock('../../../../../data/rules/use_rule_catalog', () => ({
  useRuleCatalog: () => mockUseRuleCatalog(),
}));
jest.mock('../../../../../data/relay_apps/use_relay_app_bindings', () => ({
  ...jest.requireActual('../../../../../data/relay_apps/use_relay_app_bindings'),
  useAllRelayAppBindings: () => ({
    bindings: [],
    isLoading: false,
    isError: false,
    isComplete: true,
  }),
}));

const legacyPatternTrigger: TriggerFormValues = {
  kind: 'alert',
  ruleNamePattern: 'cpu',
  ruleNames: [],
  ruleTags: [],
  severities: [],
  alertSources: [],
  alertSourceMode: 'include',
  ruleTypeIds: [],
  actionGroups: [],
  messageFilter: '',
  messageFilterRegex: false,
};

const onTriggerChange = jest.fn();

const TriggerSection = ({
  initialTrigger,
  readOnly = false,
}: {
  initialTrigger?: TriggerFormValues;
  readOnly?: boolean;
}) => {
  const [trigger, setTrigger] = useState(initialTrigger);
  const [instructions, setInstructions] = useState('');
  const [dailyDispatchLimit, setDailyDispatchLimit] = useState('20');
  return (
    <I18nProvider>
      <AutomationTriggerSection
        readOnly={readOnly}
        trigger={trigger}
        instructions={instructions}
        onInstructionsChange={setInstructions}
        dailyDispatchLimit={dailyDispatchLimit}
        onTriggerChange={(next) => {
          onTriggerChange(next);
          setTrigger(next);
        }}
        onDailyDispatchLimitChange={setDailyDispatchLimit}
      />
    </I18nProvider>
  );
};

const selectTrigger = async (testSubject: string, label: string) => {
  fireEvent.click(screen.getByTestId(testSubject));
  fireEvent.click(await screen.findByText(label));
};

const lastTrigger = () => onTriggerChange.mock.calls[onTriggerChange.mock.calls.length - 1][0];

describe('AutomationTriggerSection', () => {
  beforeEach(() => {
    mockUseRuleCatalog.mockReturnValue(defaultCatalog);
  });

  beforeEach(() => onTriggerChange.mockClear());

  it('reveals instructions with the selected trigger and preserves them when changing or removing it', async () => {
    render(<TriggerSection />);
    expect(screen.queryByTestId('automationInstructions')).not.toBeInTheDocument();
    await selectTrigger('automationAddTrigger', 'Alert triggered');
    const instructions = screen.getByRole('textbox', { name: 'Additional Instructions' });
    expect(screen.getByTestId('automationDailyLimit')).toAppearBefore(instructions);
    expect(instructions).toHaveAttribute('placeholder', expect.stringContaining('Optionally'));
    expect(instructions).toHaveAttribute('maxlength', '5000');
    fireEvent.change(instructions, { target: { value: 'Focus on checkout' } });
    await selectTrigger('automationChangeTrigger', 'Every…');
    expect(screen.getByRole('textbox', { name: 'Instructions' })).toHaveValue('Focus on checkout');
    expect(screen.getByRole('textbox', { name: 'Instructions' })).toBeRequired();
    fireEvent.click(screen.getByTestId('automationRemoveTrigger'));
    expect(screen.queryByTestId('automationInstructions')).not.toBeInTheDocument();
    await selectTrigger('automationAddTrigger', 'Alert triggered');
    expect(screen.getByRole('textbox', { name: 'Additional Instructions' })).toHaveValue(
      'Focus on checkout'
    );
    expect(screen.queryByTestId('automationInstructionMode')).not.toBeInTheDocument();
  });

  it('waits until instructions are blurred to show required errors after changing triggers', async () => {
    render(<TriggerSection initialTrigger={legacyPatternTrigger} />);
    fireEvent.blur(screen.getByRole('textbox', { name: 'Additional Instructions' }));
    await selectTrigger('automationChangeTrigger', 'Every…');

    const instructions = screen.getByRole('textbox', { name: 'Instructions' });
    expect(instructions).toBeRequired();
    expect(instructions).toBeValid();
    expect(
      screen.queryByText(
        'Add instructions describing what this scheduled automation should investigate.'
      )
    ).not.toBeInTheDocument();

    fireEvent.blur(instructions);
    expect(instructions).toBeInvalid();
    expect(
      screen.getByText(
        'Add instructions describing what this scheduled automation should investigate.'
      )
    ).toBeInTheDocument();
    fireEvent.change(instructions, { target: { value: 'Review checkout errors' } });
    expect(instructions).toBeValid();
    fireEvent.change(instructions, { target: { value: '' } });
    expect(instructions).toBeInvalid();

    await selectTrigger('automationChangeTrigger', 'Alert triggered');
    expect(screen.getByRole('textbox', { name: 'Additional Instructions' })).toBeValid();
    await selectTrigger('automationChangeTrigger', 'Every…');
    expect(screen.getByRole('textbox', { name: 'Instructions' })).toBeValid();
  });

  it('keeps the existing rule selection when reselecting Alert triggered', async () => {
    render(<TriggerSection initialTrigger={legacyPatternTrigger} />);
    await selectTrigger('automationChangeTrigger', 'Alert triggered');

    expect(screen.getByTestId('automationRulePicker')).toHaveTextContent('cpu');
    expect(screen.getByTestId('automationAlertSources')).toHaveTextContent('any source');
  });

  it('removes the trigger', async () => {
    render(<TriggerSection />);
    await selectTrigger('automationAddTrigger', 'Alert triggered');

    fireEvent.click(screen.getByTestId('automationRemoveTrigger'));

    expect(lastTrigger()).toBeUndefined();
    expect(screen.getByTestId('automationAddTrigger')).toBeInTheDocument();
  });

  it('configures an alert trigger', async () => {
    render(<TriggerSection />);
    await selectTrigger('automationAddTrigger', 'Alert triggered');

    expect(screen.getByText('When an alert')).toBeInTheDocument();
    expect(screen.getByTestId('automationAlertSources')).toAppearBefore(
      screen.getByTestId('automationRulePicker')
    );
    expect(screen.getByTestId('automationDailyLimit')).toHaveValue(20);

    fireEvent.click(screen.getByTestId('automationRulePicker'));
    fireEvent.click(await screen.findByText('CPU usage high'));
    expect(lastTrigger()).toMatchObject({ kind: 'alert', ruleNames: ['CPU usage high'] });
    expect(screen.getByTestId('automationRulePicker')).toHaveTextContent('CPU usage high');
    expect(screen.getByText('changes to')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it.each(['elastic.significant_events', 'external', 'datadog'])(
    'hides the rule picker for the source %s',
    (source) => {
      render(
        <TriggerSection
          initialTrigger={{ ...legacyPatternTrigger, alertSources: [source], ruleNamePattern: '' }}
        />
      );
      expect(screen.queryByTestId('automationRulePicker')).not.toBeInTheDocument();
    }
  );

  it.each([
    { ruleNamePattern: 'cpu', ruleNames: [], ruleTags: [], label: 'cpu' },
    { ruleNamePattern: '', ruleNames: ['Disk full'], ruleTags: [], label: 'Disk full' },
    { ruleNamePattern: '', ruleNames: [], ruleTags: ['unknown-tag'], label: 'unknown-tag' },
  ])(
    'clears saved filters for a ruleless source using the rule picker ($label)',
    async ({ label, ...filters }) => {
      render(
        <TriggerSection
          initialTrigger={{
            ...legacyPatternTrigger,
            alertSources: ['elastic.significant_events'],
            ...filters,
          }}
        />
      );

      const rules = screen.getByTestId('automationRulePicker');
      expect(rules).toHaveTextContent(label);
      fireEvent.click(rules);
      fireEvent.click(await screen.findByTestId('automationRuleClear'));
      expect(lastTrigger()).toMatchObject({ ruleNamePattern: '', ruleNames: [], ruleTags: [] });
      expect(screen.queryByTestId('automationRulePicker')).not.toBeInTheDocument();
    }
  );

  it('shows saved rule filters for ruleless sources in read-only details', () => {
    render(
      <TriggerSection
        initialTrigger={{
          ...legacyPatternTrigger,
          alertSources: ['elastic.significant_events'],
          ruleNames: ['Disk full'],
          ruleTags: ['infra'],
        }}
        readOnly
      />
    );

    expect(screen.getByText('cpu, Disk full, infra')).toBeInTheDocument();
    expect(screen.queryByTestId('automationRulePicker')).not.toBeInTheDocument();
  });

  it('clears rule filters when switching to Significant events', async () => {
    render(<TriggerSection initialTrigger={legacyPatternTrigger} />);

    fireEvent.click(screen.getByTestId('automationAlertSources'));
    fireEvent.click(
      within(screen.getByTestId('automationAlertSourcesInput')).getByRole('combobox')
    );
    fireEvent.click(await screen.findByRole('option', { name: 'Significant events' }));

    expect(screen.queryByTestId('automationRulePicker')).not.toBeInTheDocument();
    expect(lastTrigger()).toMatchObject({
      alertSources: ['elastic.significant_events'],
      ruleNamePattern: '',
      ruleNames: [],
      ruleTags: [],
    });
  });

  it.each([
    { alertSources: ['classic'] },
    { alertSources: ['internal'] },
    { alertSources: ['internal', 'elastic.significant_events'] },
    { alertSources: ['elastic.significant_events'], alertSourceMode: 'exclude' as const },
  ])('offers the rule picker when the source filter allows rules (%j)', (sourceFilter) => {
    render(<TriggerSection initialTrigger={{ ...legacyPatternTrigger, ...sourceFilter }} />);
    expect(screen.getByTestId('automationRulePicker')).toBeInTheDocument();
  });

  it('selects rules and tags in the rule picker', async () => {
    render(<TriggerSection />);
    await selectTrigger('automationAddTrigger', 'Alert triggered');
    fireEvent.click(screen.getByTestId('automationRulePicker'));

    fireEvent.click(await screen.findByText('Disk full'));
    expect(lastTrigger()).toMatchObject({ ruleNames: ['Disk full'] });

    fireEvent.click(screen.getByTestId('automationRulePickerTab-tags'));
    expect((await screen.findAllByText('2 rules now')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('infra'));
    expect(lastTrigger()).toMatchObject({ ruleNames: ['Disk full'], ruleTags: ['infra'] });
    expect(screen.getByTestId('automationRulePicker')).toHaveTextContent('3 rules');

    fireEvent.click(screen.getByTestId('automationRuleClear'));
    expect(lastTrigger()).toMatchObject({ ruleNames: [], ruleTags: [] });
  });

  it('selects and clears named severities without changing the rule filter', async () => {
    render(
      <TriggerSection initialTrigger={{ ...legacyPatternTrigger, alertSources: ['classic'] }} />
    );
    expect(screen.getByTestId('automationAlertSources')).toHaveTextContent('Classic');
    expect(screen.getByTestId('automationAlertSeverity')).toHaveTextContent('Any severity');
    expect(
      screen.getByText(
        'Severity is checked when the alert becomes active. Later severity changes do not trigger an investigation.'
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('automationAlertSeverity'));
    fireEvent.click(await screen.findByRole('option', { name: 'High' }));
    fireEvent.click(screen.getByRole('option', { name: 'Major' }));
    fireEvent.click(screen.getByRole('option', { name: 'Warning' }));
    expect(lastTrigger()).toMatchObject({
      ruleNamePattern: 'cpu',
      severities: ['major', 'high', 'warning'],
      alertSources: ['classic'],
    });
    fireEvent.click(screen.getByRole('option', { name: 'High' }));
    fireEvent.click(screen.getByRole('option', { name: 'Major' }));
    fireEvent.click(screen.getByRole('option', { name: 'Warning' }));
    expect(lastTrigger().severities).toEqual([]);
    expect(screen.getByTestId('automationAlertSeverity')).toHaveTextContent('Any severity');
  });

  it('shows selected severities and activation-time semantics in read-only details', () => {
    render(
      <TriggerSection
        initialTrigger={{ ...legacyPatternTrigger, severities: ['major', 'high'] }}
        readOnly
      />
    );
    expect(screen.getByText('Major or High')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Severity is checked when the alert becomes active. Later severity changes do not trigger an investigation.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId('automationAlertSeverity')).not.toBeInTheDocument();
  });

  it('omits severity details when a saved automation has no severity filter', () => {
    render(<TriggerSection initialTrigger={legacyPatternTrigger} readOnly />);

    expect(screen.queryByText('with severity')).not.toBeInTheDocument();
    expect(screen.queryByText('Any severity')).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        'Severity is checked when the alert becomes active. Later severity changes do not trigger an investigation.'
      )
    ).not.toBeInTheDocument();
  });

  it('replaces the legacy name pattern when rules are picked', async () => {
    render(<TriggerSection initialTrigger={legacyPatternTrigger} />);
    fireEvent.click(screen.getByTestId('automationRulePicker'));
    fireEvent.click(await screen.findByText('Disk full'));
    expect(lastTrigger()).toMatchObject({ ruleNamePattern: '', ruleNames: ['Disk full'] });
  });

  it('shows an error instead of an empty rule list when rules fail to load', async () => {
    mockUseRuleCatalog.mockReturnValue({ data: undefined, isError: true });
    render(<TriggerSection initialTrigger={{ ...legacyPatternTrigger, ruleNamePattern: '' }} />);
    fireEvent.click(screen.getByTestId('automationRulePicker'));
    expect(await screen.findByText('Unable to load rules.')).toBeInTheDocument();
  });

  it('does not offer bulk selection beyond the rule name limit', async () => {
    const rules = Array.from({ length: 101 }, (_, index) => ({ name: `Rule ${index}`, tags: [] }));
    mockUseRuleCatalog.mockReturnValue({ data: rules, isError: false });
    render(<TriggerSection initialTrigger={{ ...legacyPatternTrigger, ruleNamePattern: '' }} />);
    fireEvent.click(screen.getByTestId('automationRulePicker'));
    fireEvent.change(await screen.findByTestId('automationRulePickerSearch'), {
      target: { value: 'Rule' },
    });
    expect(screen.queryByTestId('automationRuleSelectShown')).not.toBeInTheDocument();
  });

  it('keeps the hourly window on whole hours', async () => {
    render(<TriggerSection />);
    await selectTrigger('automationAddTrigger', 'Every…');
    fireEvent.click(screen.getByLabelText('between hours'));

    const start = screen.getByLabelText('Start time');
    const end = screen.getByLabelText('End time');
    fireEvent.change(start, { target: { value: '09:30' } });
    fireEvent.change(end, { target: { value: '17:45' } });

    expect(start).toHaveAttribute('step', '3600');
    expect(end).toHaveAttribute('step', '3600');
    expect(start).toHaveValue('09:00');
    expect(end).toHaveValue('17:00');
    expect(toPresetSchedule(lastTrigger())).toMatchObject({ hourWindow: { start: 9, end: 17 } });
  });

  it('configures a weekly schedule', async () => {
    render(<TriggerSection />);
    await selectTrigger('automationAddTrigger', 'Every…');

    expect(screen.getByText('between hours')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('between hours'));
    expect(lastTrigger()).toMatchObject({ betweenHours: true });
    expect(screen.getByLabelText('Start time')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('automationScheduleUnit'));
    fireEvent.click(await screen.findByText('Week'));
    expect(lastTrigger()).toMatchObject({ unit: 'week', daysOfWeek: [1, 2, 3, 4, 5] });

    fireEvent.click(screen.getByText('Mon'));
    expect(lastTrigger()).toMatchObject({ daysOfWeek: [2, 3, 4, 5] });
    fireEvent.click(screen.getByText('Sun'));
    expect(lastTrigger()).toMatchObject({ daysOfWeek: [2, 3, 4, 5, 0] });
  });

  it('lists IANA timezones with their offset', async () => {
    render(<TriggerSection />);
    await selectTrigger('automationAddTrigger', 'Every…');
    fireEvent.click(screen.getByLabelText('between hours'));

    fireEvent.click(screen.getByTestId('automationTimezone'));
    fireEvent.change(await screen.findByPlaceholderText('City or timezone…'), {
      target: { value: 'Tokyo' },
    });
    expect(await screen.findByText('GMT+9')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Asia/Tokyo'));
    expect(lastTrigger()).toMatchObject({ kind: 'every', timezone: 'Asia/Tokyo' });
  });

  it('flags an invalid daily limit', async () => {
    render(<TriggerSection />);
    await selectTrigger('automationAddTrigger', 'Alert triggered');

    fireEvent.change(screen.getByTestId('automationDailyLimit'), { target: { value: '0' } });
    expect(screen.getByTestId('automationDailyLimit')).toBeInvalid();
  });
});
