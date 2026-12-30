/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { EventsCoverageCallout } from './events_coverage_callout';

jest.mock('../../../../hooks/use_kibana_services');

const renderCallout = (coverage: React.ComponentProps<typeof EventsCoverageCallout>['coverage']) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <EventsCoverageCallout coverage={coverage} />
      </EuiProvider>
    </I18nProvider>
  );

const CALLOUT = 'digitalExperienceOverviewEventsCoverage';

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('EventsCoverageCallout', () => {
  it('shows nothing when the events cover the time range', () => {
    renderCallout(undefined);

    expect(screen.queryByTestId(CALLOUT)).not.toBeInTheDocument();
  });

  it('says where the events start, and that the values leave out the time before', () => {
    renderCallout({ from: Date.UTC(2026, 10, 20, 12) });

    const callout = screen.getByTestId(CALLOUT);
    expect(callout).toHaveTextContent('Events only reach back to');
    expect(callout).toHaveTextContent('2026');
    expect(callout).toHaveTextContent('leave out the time before then');
  });

  it('says there are no events at all, and points to the summaries', () => {
    renderCallout({ from: null });

    const callout = screen.getByTestId(CALLOUT);
    expect(callout).toHaveTextContent('No events to answer a query or page filter');
    expect(callout).toHaveTextContent('none are kept for this application');
  });
});
