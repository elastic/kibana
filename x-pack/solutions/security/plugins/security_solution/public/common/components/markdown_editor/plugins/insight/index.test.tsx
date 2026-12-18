/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import moment from 'moment';
import { TestProviders } from '../../../../mock';
import {
  DEFAULT_FROM,
  DEFAULT_APP_TIME_RANGE,
  DEFAULT_TO,
} from '../../../../../../common/constants';
import { KibanaServices, useKibana } from '../../../../lib/kibana';
import type { DefaultTimeRangeSetting } from '../../../../utils/default_date_settings';
import { plugin, renderer as Renderer } from '.';
import type { InvestigateInTimelineButtonProps } from '../../../event_details/investigate_in_timeline_button';
import { useUpsellingMessage } from '../../../../hooks/use_upselling';
import { useIsInSecurityApp } from '../../../../hooks/is_in_security_app';
import { useOpenTimelineInNewTab } from '../../../../hooks/timeline/use_open_timeline_in_new_tab';

jest.mock('../../../../lib/kibana');
const mockGetServices = KibanaServices.get as jest.Mock;

jest.mock('../../../../hooks/is_in_security_app');
jest.mock('../../../../hooks/timeline/use_open_timeline_in_new_tab');
const openAdHocTimelineInNewTab = jest.fn();

jest.mock('../../../event_details/investigate_in_timeline_button', () => {
  const originalModule = jest.requireActual(
    '../../../event_details/investigate_in_timeline_button'
  );
  return {
    ...originalModule,
    InvestigateInTimelineButton: function InvestigateInTimelineButton(
      props: InvestigateInTimelineButtonProps
    ) {
      return (
        <div
          data-test-subj="insight-investigate-in-timeline-button"
          data-timerange-from={props.timeRange?.from}
          data-timerange-to={props.timeRange?.to}
          data-timerange-kind={props.timeRange?.kind}
        />
      );
    },
  };
});
const mockTimeRange = (
  timeRange: DefaultTimeRangeSetting = { from: DEFAULT_FROM, to: DEFAULT_TO }
) => {
  mockGetServices.mockImplementation(() => ({
    uiSettings: {
      get: (key: string) => {
        switch (key) {
          case DEFAULT_APP_TIME_RANGE:
            return timeRange;
          default:
            throw new Error(`Unexpected config key: ${key}`);
        }
      },
    },
  }));
};

jest.mock('../../../../hooks/use_upselling');

describe('insight component renderer', () => {
  beforeEach(() => {
    (useIsInSecurityApp as jest.Mock).mockReturnValue(true);
    (useOpenTimelineInNewTab as jest.Mock).mockReturnValue({ openAdHocTimelineInNewTab });
    openAdHocTimelineInNewTab.mockClear();
  });

  describe('when there is no upselling message', () => {
    beforeAll(() => {
      (useUpsellingMessage as jest.Mock).mockReturnValue(null);
      mockTimeRange(null);
    });
    it('renders correctly with valid date strings with no timestamp from results', () => {
      render(
        <TestProviders>
          <Renderer
            label={'test label'}
            description={'test description'}
            providers={
              '[[{"field":"event.id","value":"{{kibana.alert.original_event.id}}","queryType":"phrase", "excluded": "false"}],[{"field":"event.category","value":"network","queryType":"phrase", "excluded": "false"}},{"field":"process.pid","value":"process.pid","queryType":"phrase", "excluded": "false", "valueType":"number"}}]]'
            }
          />
        </TestProviders>
      );
      const timelineButton = screen.getByTestId('insight-investigate-in-timeline-button');
      const relativeTo = timelineButton.getAttribute('data-timerange-to') || '';
      const relativeFrom = timelineButton.getAttribute('data-timerange-from') || '';
      expect(timelineButton).toHaveAttribute('data-timerange-kind', 'relative');
      try {
        const toDate = new Date(relativeTo);
        const fromDate = new Date(relativeFrom);
        expect(moment(toDate).isValid()).toBe(true);
        expect(moment(fromDate).isValid()).toBe(true);
      } catch {
        expect(false).toBe(true);
      }
    });
  });

  describe('when rendered outside of the Security Solution app (e.g. Discover)', () => {
    beforeAll(() => {
      (useUpsellingMessage as jest.Mock).mockReturnValue(null);
      mockTimeRange(null);
    });
    beforeEach(() => {
      (useIsInSecurityApp as jest.Mock).mockReturnValue(false);
    });
    it('opens the timeline in a new tab instead of in-place', () => {
      render(
        <TestProviders>
          <Renderer
            label={'test label'}
            description={'test description'}
            providers={
              '[[{"field":"event.category","value":"network","queryType":"phrase", "excluded": "false"}]]'
            }
          />
        </TestProviders>
      );
      fireEvent.click(screen.getByTestId('insight-investigate-in-timeline-button'));
      expect(openAdHocTimelineInNewTab).toHaveBeenCalledTimes(1);
    });
    it('reports the click once with its entry point', () => {
      const { reportEvent } = (useKibana as jest.Mock)().services.telemetry;
      reportEvent.mockClear();
      render(
        <TestProviders>
          <Renderer
            label={'test label'}
            description={'test description'}
            providers={
              '[[{"field":"event.category","value":"network","queryType":"phrase", "excluded": "false"}]]'
            }
          />
        </TestProviders>
      );
      fireEvent.click(screen.getByTestId('insight-investigate-in-timeline-button'));
      expect(reportEvent).toHaveBeenCalledTimes(1);
      expect(reportEvent).toHaveBeenCalledWith('Investigate Action Clicked', {
        entryPoint: 'investigation_guide',
      });
    });
  });

  describe('when there is an upselling message', () => {
    beforeAll(() => {
      (useUpsellingMessage as jest.Mock).mockReturnValue('Go for Platinum!');
      mockTimeRange(null);
    });
    it('renders a disabled eui button with label', () => {
      const { getByText } = render(
        <TestProviders>
          <Renderer
            label={'test label'}
            description={'test description'}
            providers={
              '[[{"field":"event.id","value":"{{kibana.alert.original_event.id}}","queryType":"phrase", "excluded": "false"}],[{"field":"event.category","value":"network","queryType":"phrase", "excluded": "false"}},{"field":"process.pid","value":"process.pid","queryType":"phrase", "excluded": "false", "valueType":"number"}}]]'
            }
          />
        </TestProviders>
      );
      expect(getByText((_, element) => element?.tagName === 'BUTTON')).toHaveAttribute(
        'disabled',
        ''
      );
    });
  });
});

describe('plugin', () => {
  it('renders insightsUpsellingMessage when provided', () => {
    const insightsUpsellingMessage = 'test message';
    const result = plugin({ insightsUpsellingMessage });

    expect(result.button.label).toEqual(insightsUpsellingMessage);
  });

  it('disables the button when insightsUpsellingMessage is provided', () => {
    const insightsUpsellingMessage = 'test message';
    const result = plugin({ insightsUpsellingMessage });

    expect(result.button.isDisabled).toBeTruthy();
  });

  it('show investigate message when insightsUpsellingMessage is not provided', () => {
    const result = plugin({ insightsUpsellingMessage: undefined });

    expect(result.button.label).toEqual('Investigate');
  });
});
