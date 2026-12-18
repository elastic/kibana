/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { AdvancedSettingsSection } from './advanced_settings_section';
import { createTriggerFormValues } from './automation_form_values';

jest.mock('../../hooks/use_global_limit', () => ({
  useGlobalLimit: () => ({ isReached: false }),
}));

describe('AdvancedSettingsSection', () => {
  it.each([
    { name: 'a healthy limit', limit: '20', usedToday: 3, expanded: 'false' },
    { name: 'a reached limit', limit: '10', usedToday: 10, expanded: 'true' },
    { name: 'an invalid limit', limit: '0', usedToday: undefined, expanded: 'true' },
  ])('is expanded=$expanded for $name', ({ limit, usedToday, expanded }) => {
    render(
      <I18nProvider>
        <AdvancedSettingsSection
          trigger={createTriggerFormValues('alert')}
          dailyDispatchLimit={limit}
          onDailyDispatchLimitChange={jest.fn()}
          usedToday={usedToday}
          readOnly={false}
        />
      </I18nProvider>
    );

    expect(screen.getByRole('button', { name: 'Advanced settings' })).toHaveAttribute(
      'aria-expanded',
      expanded
    );
  });
});
