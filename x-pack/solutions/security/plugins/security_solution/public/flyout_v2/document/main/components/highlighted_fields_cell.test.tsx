/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import {
  HIGHLIGHTED_FIELDS_AGENT_STATUS_CELL_TEST_ID,
  HIGHLIGHTED_FIELDS_BASIC_CELL_TEST_ID,
  HIGHLIGHTED_FIELDS_CELL_TEST_ID,
} from './test_ids';
import { HighlightedFieldsCell } from './highlighted_fields_cell';
import { TestProviders } from '../../../../common/mock';
import { useGetAgentStatus } from '../../../../management/hooks/agents/use_get_agent_status';
import { createTelemetryServiceMock } from '../../../../common/lib/telemetry/telemetry_service.mock';
import { OpenFlyoutLink } from '../../../shared/components/open_flyout_link';
import type { DataTableRecord } from '@kbn/discover-utils';
import type { DataView } from '@kbn/data-views-plugin/public';
import {
  FLYOUT_FORMATTED_LINK_TEST_ID,
  FLYOUT_FORMATTED_VALUE_TEST_ID,
} from '../../../shared/components/flyout_formatted_value';

jest.mock('../../../../management/hooks');
jest.mock('../../../../management/hooks/agents/use_get_agent_status');

const mockedTelemetry = createTelemetryServiceMock();
const mockOpenSystemFlyout = jest.fn();
jest.mock('../../../../common/lib/kibana', () => {
  const kibanaActual = jest.requireActual('../../../../common/lib/kibana');
  return {
    ...kibanaActual,
    useKibana: () => ({
      ...kibanaActual.useKibana(),
      services: {
        ...kibanaActual.useKibana().services,
        telemetry: mockedTelemetry,
        overlays: {
          ...kibanaActual.useKibana().services.overlays,
          openSystemFlyout: mockOpenSystemFlyout,
        },
      },
    }),
    useUiSetting: jest.fn().mockReturnValue(false),
  };
});

const useGetAgentStatusMock = useGetAgentStatus as jest.Mock;

const renderHighlightedFieldsCell = (values: string[], field: string) =>
  render(
    <TestProviders>
      <HighlightedFieldsCell values={values} field={field} />
    </TestProviders>
  );

describe('<HighlightedFieldsCell />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should render a basic cell', () => {
    const { getByTestId } = renderHighlightedFieldsCell(['value'], 'field');

    expect(getByTestId(HIGHLIGHTED_FIELDS_BASIC_CELL_TEST_ID)).toBeInTheDocument();
  });

  it('should open network details flyout when click on ip with renderFlyoutLink', () => {
    const { getByTestId } = render(
      <TestProviders>
        <HighlightedFieldsCell
          values={['100:XXX:XXX']}
          field="source.ip"
          renderFlyoutLink={OpenFlyoutLink}
        />
      </TestProviders>
    );

    getByTestId('securitySolutionFlyoutOpenFlyoutLink').click();
    expect(mockOpenSystemFlyout).toHaveBeenCalled();
  });

  it('should render agent status cell if field is `agent.status`', () => {
    useGetAgentStatusMock.mockReturnValue({
      isFetched: true,
      isLoading: false,
    });
    const { getByTestId } = render(
      <TestProviders>
        <HighlightedFieldsCell values={['value']} field={'agent.status'} />
      </TestProviders>
    );

    expect(getByTestId(HIGHLIGHTED_FIELDS_AGENT_STATUS_CELL_TEST_ID)).toBeInTheDocument();
  });

  it('should render SentinelOne agent status cell if field is agent.status and `originalField` is `observer.serial_number`', () => {
    useGetAgentStatusMock.mockReturnValue({
      isFetched: true,
      isLoading: false,
    });

    const { getByTestId } = render(
      <TestProviders>
        <HighlightedFieldsCell
          values={['value']}
          field={'agent.status'}
          originalField="observer.serial_number"
        />
      </TestProviders>
    );

    expect(getByTestId(HIGHLIGHTED_FIELDS_AGENT_STATUS_CELL_TEST_ID)).toBeInTheDocument();
  });

  it('should render Crowdstrike agent status cell if field is agent.status and `originalField` is `crowdstrike.event.DeviceId`', () => {
    useGetAgentStatusMock.mockReturnValue({
      isFetched: true,
      isLoading: false,
    });

    const { getByTestId } = render(
      <TestProviders>
        <HighlightedFieldsCell
          values={['value']}
          field={'agent.status'}
          originalField="crowdstrike.event.DeviceId"
        />
      </TestProviders>
    );

    expect(getByTestId(HIGHLIGHTED_FIELDS_AGENT_STATUS_CELL_TEST_ID)).toBeInTheDocument();
  });

  it('should not render if values is null', () => {
    const { container } = render(
      <TestProviders>
        <HighlightedFieldsCell values={null} field={'field'} />
      </TestProviders>
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('should truncate content if too large', () => {
    const values = new Array(5).fill(null).map((_, i) => i.toString());
    const { container } = render(
      <TestProviders>
        <HighlightedFieldsCell values={values} field={'field'} />
      </TestProviders>
    );

    function getDisplayedValues() {
      return container.querySelectorAll(`[data-test-subj$=${HIGHLIGHTED_FIELDS_CELL_TEST_ID}]`);
    }

    function getToggleButton() {
      return container.querySelector('[data-test-subj="toggle-show-more-button"]');
    }

    //  Only the first 2 values should be displayed by default
    expect(getDisplayedValues().length).toBe(2);

    //  The toggle button to see all the values should be visible
    expect(getToggleButton()).toBeVisible();

    //  Click the toggle button and check that the rest of the elements are visible
    fireEvent.click(getToggleButton()!);
    expect(getDisplayedValues().length).toBe(values.length);

    //  Click the toggle button again and check that the rest of the elements has been hidden
    fireEvent.click(getToggleButton()!);
    expect(getDisplayedValues().length).toBe(2);
  });

  describe('field formatters', () => {
    const hit = {
      id: '1',
      raw: {},
      flattened: { 'network.bytes': [1024, 2048], 'event.url': 'https://example.com/incident/1' },
    } as unknown as DataTableRecord;

    it('should render the data view formatter output with the raw values', () => {
      const convertToReact = jest.fn((value: number) => `${value / 1024}KB`);
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({ type: { id: 'bytes' }, convertToReact }),
        fields: { getByName: () => undefined },
      } as unknown as DataView;

      const { getAllByTestId } = render(
        <TestProviders>
          <HighlightedFieldsCell
            values={['1024', '2048']}
            field="network.bytes"
            hit={hit}
            formatDataView={formatDataView}
          />
        </TestProviders>
      );

      const formatted = getAllByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID);
      expect(formatted[0]).toHaveTextContent('1KB');
      expect(formatted[1]).toHaveTextContent('2KB');
    });

    it('should render event.url as a link with a url formatter of link type', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({
          type: { id: 'url' },
          param: (name: string) => (name === 'type' ? 'a' : undefined),
        }),
      } as unknown as DataView;

      const { getByTestId } = render(
        <TestProviders>
          <HighlightedFieldsCell
            values={['https://example.com/incident/1']}
            field="event.url"
            hit={hit}
            formatDataView={formatDataView}
          />
        </TestProviders>
      );

      expect(getByTestId(FLYOUT_FORMATTED_LINK_TEST_ID)).toHaveAttribute(
        'href',
        'https://example.com/incident/1'
      );
    });

    it('should render event.url as plain text without a formatter', () => {
      const { queryByTestId, getByText } = render(
        <TestProviders>
          <HighlightedFieldsCell
            values={['https://example.com/incident/1']}
            field="event.url"
            hit={hit}
          />
        </TestProviders>
      );

      expect(queryByTestId(FLYOUT_FORMATTED_LINK_TEST_ID)).not.toBeInTheDocument();
      expect(getByText('https://example.com/incident/1')).toBeInTheDocument();
    });

    it('should apply a text formatter to a field that opens a flyout', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({
          type: { id: 'string' },
          param: () => 'lower',
          convertToReact: () => 'alice',
        }),
        fields: { getByName: () => undefined },
      } as unknown as DataView;

      const { getByTestId } = render(
        <TestProviders>
          <HighlightedFieldsCell
            values={['Alice']}
            field="user.name"
            hit={hit}
            formatDataView={formatDataView}
          />
        </TestProviders>
      );

      expect(getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).toHaveTextContent('alice');
    });

    it('should ignore a url formatter inside a flyout link', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({
          type: { id: 'url' },
          param: (name: string) => (name === 'type' ? 'a' : undefined),
        }),
      } as unknown as DataView;

      const { getByTestId, queryByTestId } = render(
        <TestProviders>
          <HighlightedFieldsCell
            values={['Alice']}
            field="user.name"
            hit={hit}
            formatDataView={formatDataView}
            renderFlyoutLink={OpenFlyoutLink}
          />
        </TestProviders>
      );

      expect(queryByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).not.toBeInTheDocument();
      expect(getByTestId('securitySolutionFlyoutOpenFlyoutLink')).toHaveTextContent('Alice');
    });

    it('should render a basic cell when the formatter is blocked', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({ type: { id: 'custom' } }),
      } as unknown as DataView;

      const { getByTestId, queryByTestId } = render(
        <TestProviders>
          <HighlightedFieldsCell
            values={['1024']}
            field="network.bytes"
            hit={hit}
            formatDataView={formatDataView}
          />
        </TestProviders>
      );

      expect(queryByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).not.toBeInTheDocument();
      expect(getByTestId(HIGHLIGHTED_FIELDS_BASIC_CELL_TEST_ID)).toHaveTextContent('1024');
    });
  });
});
