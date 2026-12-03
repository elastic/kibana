/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { act, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { useOverviewSectionExpanded } from '../hooks/use_overview_section_expanded';
import { useFlyoutApi } from '../../../use_flyout_api';
import { createFlyoutApiMock } from '../../../use_flyout_api.mock';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { ABOUT_SECTION_TEST_ID, AboutSection } from './about_section';
import { ABOUT_SECTION_TITLE } from '../../../shared/constants/flyout_titles';

jest.mock('../../../use_flyout_api');

// Capture the `onShowRuleSummary` prop passed to AlertDescription so the test can invoke it.
let capturedOnShowRuleSummary: (() => void) | undefined;
jest.mock('./alert_description', () => ({
  AlertDescription: ({ onShowRuleSummary }: { onShowRuleSummary?: () => void }) => {
    capturedOnShowRuleSummary = onShowRuleSummary;
    return <div>{'AlertDescription'}</div>;
  },
}));

jest.mock('./alert_reason', () => ({
  AlertReason: () => <div>{'AlertReason'}</div>,
}));

jest.mock('./alert_status', () => ({
  AlertStatus: () => <div>{'AlertStatus'}</div>,
}));
jest.mock('./mitre_attack', () => ({
  MitreAttack: () => <div>{'MitreAttack'}</div>,
}));

jest.mock('./event_category_description', () => ({
  EventCategoryDescription: () => <div>{'EventCategoryDescription'}</div>,
}));

jest.mock('./event_kind_description', () => ({
  EventKindDescription: () => <div>{'EventKindDescription'}</div>,
}));

jest.mock('./event_renderer', () => ({
  EventRenderer: () => <div>{'EventRenderer'}</div>,
}));

jest.mock('../hooks/use_overview_section_expanded', () => ({
  useOverviewSectionExpanded: jest.fn(),
}));

const createMockHit = (flattened: DataTableRecord['flattened']): DataTableRecord =>
  ({
    id: '1',
    raw: {},
    flattened,
    isAnchor: false,
  }) as DataTableRecord;

const alertHit = createMockHit({
  'event.kind': 'signal',
  'kibana.alert.rule.uuid': 'rule-uuid-123',
  'kibana.alert.rule.name': 'My Rule',
});

describe('AboutSection', () => {
  const mockUseOverviewSectionExpanded = jest.mocked(useOverviewSectionExpanded);
  const flyoutApi = createFlyoutApiMock();

  beforeEach(() => {
    jest.clearAllMocks();
    capturedOnShowRuleSummary = undefined;
    jest.mocked(useFlyoutApi).mockReturnValue(flyoutApi);
  });

  it('renders the About expandable section', () => {
    mockUseOverviewSectionExpanded.mockReturnValue([true, jest.fn()]);

    const { getByTestId } = render(
      <IntlProvider locale="en">
        <AboutSection hit={alertHit} />
      </IntlProvider>
    );

    expect(getByTestId(`${ABOUT_SECTION_TEST_ID}Header`)).toHaveTextContent(ABOUT_SECTION_TITLE);
  });

  it('is expanded by default when nothing is stored', () => {
    mockUseOverviewSectionExpanded.mockReturnValue([true, jest.fn()]);
    render(
      <IntlProvider locale="en">
        <AboutSection hit={alertHit} />
      </IntlProvider>
    );

    expect(mockUseOverviewSectionExpanded).toHaveBeenCalledWith(
      expect.objectContaining({ defaultValue: true })
    );
  });

  it('renders the component collapsed if value is false in local storage', async () => {
    mockUseOverviewSectionExpanded.mockReturnValue([false, jest.fn()]);

    const { getByTestId } = render(
      <IntlProvider locale="en">
        <AboutSection hit={alertHit} />
      </IntlProvider>
    );

    await act(async () => {
      expect(getByTestId(`${ABOUT_SECTION_TEST_ID}Content`)).not.toBeVisible();
    });
  });

  it('renders the component expanded if value is true in local storage', async () => {
    mockUseOverviewSectionExpanded.mockReturnValue([true, jest.fn()]);

    const { getByTestId, getByText } = render(
      <IntlProvider locale="en">
        <AboutSection hit={alertHit} />
      </IntlProvider>
    );

    await act(async () => {
      expect(getByTestId(`${ABOUT_SECTION_TEST_ID}Content`)).toBeVisible();
      expect(getByText('AlertDescription')).toBeInTheDocument();
      expect(getByText('AlertReason')).toBeInTheDocument();
      expect(getByText('AlertStatus')).toBeInTheDocument();
      expect(getByText('MitreAttack')).toBeInTheDocument();
    });
  });

  it('saves the new expanded state when the section is toggled', () => {
    const setExpanded = jest.fn();
    mockUseOverviewSectionExpanded.mockReturnValue([true, setExpanded]);

    const { getByTestId } = render(
      <IntlProvider locale="en">
        <AboutSection hit={alertHit} />
      </IntlProvider>
    );
    fireEvent.click(getByTestId(`${ABOUT_SECTION_TEST_ID}Header`));

    expect(setExpanded).toHaveBeenCalledWith(false);
  });

  it('opens the rule flyout with the alert rule id when onShowRuleSummary is invoked', () => {
    mockUseOverviewSectionExpanded.mockReturnValue([true, jest.fn()]);

    render(
      <IntlProvider locale="en">
        <AboutSection hit={alertHit} />
      </IntlProvider>
    );

    expect(capturedOnShowRuleSummary).toBeDefined();

    act(() => {
      capturedOnShowRuleSummary?.();
    });

    expect(flyoutApi.openRuleFlyout).toHaveBeenCalledTimes(1);
    expect(flyoutApi.openRuleFlyout).toHaveBeenCalledWith({
      ruleId: 'rule-uuid-123',
      origin: FLYOUT_ORIGIN.ABOUT_SECTION,
      title: 'Rule: My Rule',
    });
  });

  it('renders EventCategoryDescription and EventRenderer for event.kind === event', async () => {
    mockUseOverviewSectionExpanded.mockReturnValue([true, jest.fn()]);
    const eventHit = createMockHit({ 'event.kind': 'event' });

    const { getByText } = render(
      <IntlProvider locale="en">
        <AboutSection hit={eventHit} />
      </IntlProvider>
    );

    await act(async () => {
      expect(getByText('EventCategoryDescription')).toBeInTheDocument();
      expect(getByText('EventRenderer')).toBeInTheDocument();
    });
  });

  it('renders EventKindDescription and EventRenderer for a non-event ECS-valid event.kind', async () => {
    mockUseOverviewSectionExpanded.mockReturnValue([true, jest.fn()]);
    const metricHit = createMockHit({ 'event.kind': 'metric' });

    const { getByText } = render(
      <IntlProvider locale="en">
        <AboutSection hit={metricHit} />
      </IntlProvider>
    );

    await act(async () => {
      expect(getByText('EventKindDescription')).toBeInTheDocument();
      expect(getByText('EventRenderer')).toBeInTheDocument();
    });
  });

  it('renders only EventRenderer for a non-ECS event.kind', async () => {
    mockUseOverviewSectionExpanded.mockReturnValue([true, jest.fn()]);
    const unknownKindHit = createMockHit({ 'event.kind': 'custom-non-ecs-kind' });

    const { getByText, queryByText } = render(
      <IntlProvider locale="en">
        <AboutSection hit={unknownKindHit} />
      </IntlProvider>
    );

    await act(async () => {
      expect(getByText('EventRenderer')).toBeInTheDocument();
      expect(queryByText('EventCategoryDescription')).not.toBeInTheDocument();
      expect(queryByText('EventKindDescription')).not.toBeInTheDocument();
    });
  });

  it('renders only EventRenderer when event.kind is not set', async () => {
    mockUseOverviewSectionExpanded.mockReturnValue([true, jest.fn()]);
    const noKindHit = createMockHit({});

    const { getByText, queryByText } = render(
      <IntlProvider locale="en">
        <AboutSection hit={noKindHit} />
      </IntlProvider>
    );

    await act(async () => {
      expect(getByText('EventRenderer')).toBeInTheDocument();
      expect(queryByText('EventCategoryDescription')).not.toBeInTheDocument();
      expect(queryByText('EventKindDescription')).not.toBeInTheDocument();
    });
  });
});
