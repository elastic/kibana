/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { DailyLimitField } from './daily_limit_field';
import { useGlobalLimit } from '../../../../../pages/automations/hooks/use_global_limit';

jest.mock('../../../../../pages/automations/hooks/use_global_limit', () => ({
  useGlobalLimit: jest.fn(),
}));

describe('DailyLimitField', () => {
  beforeEach(() => {
    (useGlobalLimit as jest.Mock).mockReturnValue({ isReached: false });
  });

  it('shows the help text and reports changes', () => {
    const onChange = jest.fn();
    render(
      <I18nProvider>
        <DailyLimitField value="20" helpText="Help text" onChange={onChange} />
      </I18nProvider>
    );

    expect(screen.getByText('Help text')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('automationDailyLimit'), { target: { value: '5' } });
    expect(onChange).toHaveBeenCalledWith('5');
  });

  it('warns only when the limit is below the schedule runs per day', () => {
    const renderField = (value: string) =>
      render(
        <I18nProvider>
          <DailyLimitField
            value={value}
            helpText="Help text"
            onChange={jest.fn()}
            scheduledRunsPerDay={24}
          />
        </I18nProvider>
      );
    const callout = 'automationDailyLimitBelowScheduleCallout';

    const { unmount } = renderField('5');
    expect(screen.getByTestId(callout)).toBeInTheDocument();
    unmount();

    const { unmount: unmountAtLimit } = renderField('24');
    expect(screen.queryByTestId(callout)).not.toBeInTheDocument();
    unmountAtLimit();

    renderField('unlimited');
    expect(screen.queryByTestId(callout)).not.toBeInTheDocument();
  });

  it('flags an invalid limit', () => {
    render(
      <I18nProvider>
        <DailyLimitField value="0" helpText="Help text" onChange={jest.fn()} />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationDailyLimit')).toBeInvalid();
  });

  it('offers to raise the limit once it is reached', () => {
    const onChange = jest.fn();
    render(
      <I18nProvider>
        <DailyLimitField value="10" helpText="Help text" onChange={onChange} usedToday={10} />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationDailyLimitReachedCallout')).toHaveTextContent(
      'This automation has handled 10 triggers today (limit of 10).'
    );
    fireEvent.click(screen.getByTestId('automationDailyLimitRaise'));
    expect(onChange).toHaveBeenCalledWith('15');
  });

  it('shows no deployment limit callout for an automation that has no usage yet', () => {
    (useGlobalLimit as jest.Mock).mockReturnValue({
      isReached: true,
      blockingLimit: 'automatic_investigation',
      limit: 6,
    });
    render(
      <I18nProvider>
        <DailyLimitField value="10" helpText="Help text" onChange={jest.fn()} />
      </I18nProvider>
    );

    expect(screen.queryByTestId('automationsGlobalLimitBanner')).not.toBeInTheDocument();
  });

  it('replaces the per-automation callout with the deployment limit callout', () => {
    (useGlobalLimit as jest.Mock).mockReturnValue({
      isReached: true,
      blockingLimit: 'automatic_investigation',
      limit: 6,
      settingsHref: '/app/nightshift/settings/investigations',
    });
    render(
      <I18nProvider>
        <DailyLimitField value="10" helpText="Help text" onChange={jest.fn()} usedToday={10} />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationsGlobalLimitBanner')).toHaveTextContent(
      'Automations reached a daily run limit of 6 for this deployment'
    );
    expect(screen.queryByTestId('automationDailyLimitReachedCallout')).not.toBeInTheDocument();
    expect(screen.getByTestId('automationsGlobalLimitSettingsLink')).toHaveAttribute(
      'href',
      '/app/nightshift/settings/investigations'
    );
  });

  it('shows the callout without the raise action when read-only', () => {
    render(
      <I18nProvider>
        <DailyLimitField
          value="20"
          helpText="Help text"
          onChange={jest.fn()}
          usedToday={27}
          readOnly
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationDailyLimitReachedCallout')).toHaveTextContent(
      '7 above the limit were not addressed'
    );
    expect(screen.queryByTestId('automationDailyLimitRaise')).not.toBeInTheDocument();
  });

  it('warns when usage is approaching the limit', () => {
    render(
      <I18nProvider>
        <DailyLimitField value="10" helpText="Help text" onChange={jest.fn()} usedToday={8} />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationDailyLimitApproachingCallout')).toHaveTextContent(
      'This automation has handled 8 of 10 triggers today.'
    );
    expect(screen.queryByTestId('automationDailyLimitReachedCallout')).not.toBeInTheDocument();
  });

  it('warns about a high limit above 30', () => {
    render(
      <I18nProvider>
        <DailyLimitField value="31" helpText="Help text" onChange={jest.fn()} />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationDailyLimitSoftCapCallout')).toHaveTextContent(
      'Your plan allows up to 50 triggers per day for this automation.'
    );
  });

  it('explains an unsaved limit change while editing', () => {
    render(
      <I18nProvider>
        <DailyLimitField value="15" helpText="Help text" onChange={jest.fn()} savedLimit={10} />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationDailyLimitUnsavedCallout')).toHaveTextContent(
      'The saved limit is still 10 per day'
    );
  });

  it('starts editing with the raised limit from view mode', () => {
    const onRaiseLimit = jest.fn();
    render(
      <I18nProvider>
        <DailyLimitField
          value="10"
          helpText="Help text"
          onChange={jest.fn()}
          usedToday={10}
          onRaiseLimit={onRaiseLimit}
          readOnly
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByTestId('automationDailyLimitRaise'));

    expect(onRaiseLimit).toHaveBeenCalledWith(15);
  });

  it('hides the number input when unlimited while keeping the recommended badge', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <I18nProvider>
        <DailyLimitField value="20" helpText="Help text" onChange={onChange} />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationDailyLimit')).toHaveValue(20);
    expect(screen.getByText('Recommended: 15–20')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('automationDailyLimitUnlimited'));
    expect(onChange).toHaveBeenCalledWith('unlimited');

    rerender(
      <I18nProvider>
        <DailyLimitField value="unlimited" helpText="Help text" onChange={onChange} />
      </I18nProvider>
    );

    expect(screen.queryByTestId('automationDailyLimit')).not.toBeInTheDocument();
    expect(screen.getByText('Recommended: 15–20')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('automationDailyLimitUnlimited'));
    expect(onChange).toHaveBeenCalledWith('20');

    rerender(
      <I18nProvider>
        <DailyLimitField value="20" helpText="Help text" onChange={onChange} />
      </I18nProvider>
    );

    expect(screen.getByTestId('automationDailyLimit')).toHaveValue(20);
  });
});
