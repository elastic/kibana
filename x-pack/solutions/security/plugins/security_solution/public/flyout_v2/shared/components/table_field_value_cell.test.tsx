/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { TableId } from '@kbn/securitysolution-data-table';
import type { FieldSpec } from '@kbn/data-plugin/common';
import { DocumentDetailsContext } from '../context/document_details_context';
import type { EventFieldsData } from '../../../common/components/event_details/types';
import { TableFieldValueCell } from './table_field_value_cell';
import { TestProviders } from '../../../common/mock';
import { createTelemetryServiceMock } from '../../../common/lib/telemetry/telemetry_service.mock';
import type { OpenFlyoutLinkRenderer } from './open_flyout_link';
import type { DataTableRecord } from '@kbn/discover-utils';
import type { DataView } from '@kbn/data-views-plugin/public';
import {
  FLYOUT_FORMATTED_LINK_TEST_ID,
  FLYOUT_FORMATTED_VALUE_TEST_ID,
} from './flyout_formatted_value';
import { FLYOUT_TYPE } from '../../../common/lib/telemetry';

const mockedTelemetry = createTelemetryServiceMock();
jest.mock('../../../common/lib/kibana', () => {
  const actual = jest.requireActual('../../../common/lib/kibana');
  return {
    ...actual,
    useKibana: () => ({
      ...actual.useKibana(),
      services: {
        ...actual.useKibana().services,
        telemetry: mockedTelemetry,
      },
    }),
    useUiSetting: jest.fn().mockReturnValue(false),
  };
});

const panelContextValue = {
  eventId: 'event id',
  indexName: 'indexName',
  scopeId: 'scopeId',
} as unknown as DocumentDetailsContext;

const scopeId = 'scopeId';
const flyoutType = FLYOUT_TYPE.DOCUMENT;
const eventId = 'TUWyf3wBFCFU0qRJTauW';

const hostIpData: EventFieldsData = {
  aggregatable: true,
  ariaRowindex: 35,
  field: 'host.ip',
  isObjectArray: false,
  name: 'host.ip',
  originalValue: ['127.0.0.1', '::1', '10.1.2.3', '2001:0DB8:AC10:FE01::'],
  readFromDocValues: false,
  searchable: true,
  type: 'ip',
  values: ['127.0.0.1', '::1', '10.1.2.3', '2001:0DB8:AC10:FE01::'],
};
const hostIpValues = ['127.0.0.1', '::1', '10.1.2.3', 'fe80::4001:aff:fec8:32'];

describe('TableFieldValueCell', () => {
  beforeAll(() => {
    jest.clearAllMocks();
  });

  describe('common behavior', () => {
    beforeEach(() => {
      render(
        <TestProviders>
          <DocumentDetailsContext.Provider value={panelContextValue}>
            <TableFieldValueCell
              scopeId={scopeId}
              data={hostIpData}
              eventId={eventId}
              values={hostIpValues}
              ruleId="ruleId"
              flyoutType={flyoutType}
            />
          </DocumentDetailsContext.Provider>
        </TestProviders>
      );
    });

    it('should format multiple values such that each value is displayed on a single line', () => {
      expect(screen.getByTestId(`event-field-${hostIpData.field}`).className).toContain('column');
    });
  });

  describe('when `BrowserField` metadata is NOT available', () => {
    beforeEach(() => {
      render(
        <TestProviders>
          <DocumentDetailsContext.Provider value={panelContextValue}>
            <TableFieldValueCell
              scopeId={scopeId}
              data={hostIpData}
              eventId={eventId}
              fieldFromBrowserField={undefined} // <-- no metadata
              values={hostIpValues}
              ruleId="ruleId"
              flyoutType={flyoutType}
            />
          </DocumentDetailsContext.Provider>
        </TestProviders>
      );
    });

    it('should render each of the expected values when `fieldFromBrowserField` is undefined', () => {
      hostIpValues.forEach((value) => {
        expect(screen.getByText(value)).toBeInTheDocument();
      });
    });
  });

  describe('`message` field formatting', () => {
    const messageData: EventFieldsData = {
      aggregatable: false,
      ariaRowindex: 50,
      field: 'message',
      isObjectArray: false,
      name: 'message',
      originalValue: ['Endpoint network event'],
      readFromDocValues: false,
      searchable: true,
      type: 'string',
      values: ['Endpoint network event'],
    };
    const messageValues = ['Endpoint network event'];

    const messageFieldFromBrowserField: FieldSpec = {
      aggregatable: false,
      name: 'message',
      readFromDocValues: false,
      searchable: true,
      type: 'string',
    };

    beforeEach(() => {
      render(
        <TestProviders>
          <DocumentDetailsContext.Provider value={panelContextValue}>
            <TableFieldValueCell
              scopeId={scopeId}
              data={messageData}
              eventId={eventId}
              fieldFromBrowserField={messageFieldFromBrowserField}
              values={messageValues}
              ruleId="ruleId"
              flyoutType={flyoutType}
            />
          </DocumentDetailsContext.Provider>
        </TestProviders>
      );
    });

    it('should render special formatting for the `message` field', () => {
      expect(screen.getByTestId('event-field-message')).toBeInTheDocument();
    });

    it('should render the expected message value', () => {
      messageValues.forEach((value) => {
        expect(screen.getByText(value)).toBeInTheDocument();
      });
    });
  });

  describe('when `FieldSpec` metadata IS available', () => {
    const hostIpFieldFromBrowserField: FieldSpec = {
      aggregatable: true,
      name: 'host.ip',
      readFromDocValues: false,
      searchable: true,
      type: 'ip',
    };

    beforeEach(() => {
      render(
        <TestProviders>
          <DocumentDetailsContext.Provider value={panelContextValue}>
            <TableFieldValueCell
              scopeId={scopeId}
              data={hostIpData}
              eventId={eventId}
              fieldFromBrowserField={hostIpFieldFromBrowserField} // <-- metadata
              values={hostIpValues}
              ruleId="ruleId"
              flyoutType={flyoutType}
            />
          </DocumentDetailsContext.Provider>
        </TestProviders>
      );
    });

    it('should align items at the start of the group to prevent content from stretching (by default)', () => {
      expect(screen.getByTestId(`event-field-${hostIpData.field}`).className).toContain(
        'flexStart'
      );
    });

    it('should render each of the expected values when `fieldFromBrowserField` is provided', () => {
      hostIpValues.forEach((value) => {
        expect(screen.getByText(value)).toBeInTheDocument();
      });
    });
  });

  describe('values with leading or trailing whitespace', () => {
    // Whitespace is part of the value (it matters when building exceptions from a selection), so the
    // cell must not let the browser collapse it.
    it('should preserve whitespace so the trailing space is rendered and selectable', () => {
      render(
        <TestProviders>
          <DocumentDetailsContext.Provider value={panelContextValue}>
            <TableFieldValueCell
              scopeId={scopeId}
              data={{ ...hostIpData, field: 'process.command_line', type: 'string' }}
              eventId={eventId}
              values={['"C:\\PROGRAMM\\test" ']}
              ruleId="ruleId"
              flyoutType={flyoutType}
            />
          </DocumentDetailsContext.Provider>
        </TestProviders>
      );

      expect(screen.getByTestId('event-field-process.command_line')).toHaveStyle(
        'white-space: pre-wrap'
      );
    });
  });

  describe('when `renderFlyoutLink` is provided (new flyout)', () => {
    // Stub renderer standing in for `OpenFlyoutLink`: wraps each value in an identifiable element.
    const renderFlyoutLink: OpenFlyoutLinkRenderer = ({ field, children }) => (
      <span data-test-subj={`flyout-link-${field}`}>{children}</span>
    );

    const hostIpFieldFromBrowserField: FieldSpec = {
      aggregatable: true,
      name: 'host.ip',
      readFromDocValues: false,
      searchable: true,
      type: 'ip',
    };

    beforeEach(() => {
      render(
        <TestProviders>
          <DocumentDetailsContext.Provider value={panelContextValue}>
            <TableFieldValueCell
              scopeId={scopeId}
              data={hostIpData}
              eventId={eventId}
              fieldFromBrowserField={hostIpFieldFromBrowserField}
              values={hostIpValues}
              ruleId="ruleId"
              renderFlyoutLink={renderFlyoutLink}
              flyoutType={flyoutType}
            />
          </DocumentDetailsContext.Provider>
        </TestProviders>
      );
    });

    it('wraps each value with the injected flyout link renderer', () => {
      expect(screen.getAllByTestId('flyout-link-host.ip').length).toBe(hostIpValues.length);
    });
  });

  describe('field formatters', () => {
    const bytesData: EventFieldsData = {
      aggregatable: true,
      ariaRowindex: 1,
      field: 'network.bytes',
      isObjectArray: false,
      name: 'network.bytes',
      originalValue: ['1024'],
      readFromDocValues: false,
      searchable: true,
      type: 'number',
      values: ['1024'],
    };
    const bytesFieldFromBrowserField: FieldSpec = {
      aggregatable: true,
      name: 'network.bytes',
      readFromDocValues: false,
      searchable: true,
      type: 'number',
    };
    const hit = {
      id: eventId,
      raw: {},
      flattened: { 'network.bytes': 1024, 'event.reference': 'https://example.com/kb/1' },
    } as unknown as DataTableRecord;

    const renderCell = (
      data: EventFieldsData,
      values: string[],
      formatDataView?: DataView,
      fieldFromBrowserField?: FieldSpec
    ) =>
      render(
        <TestProviders>
          <TableFieldValueCell
            scopeId={scopeId}
            data={data}
            eventId={eventId}
            fieldFromBrowserField={fieldFromBrowserField}
            values={values}
            ruleId="ruleId"
            hit={hit}
            formatDataView={formatDataView}
            flyoutType={flyoutType}
          />
        </TestProviders>
      );

    it('should render the data view formatter output with the raw value', () => {
      const convertToReact = jest.fn().mockReturnValue('1KB');
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({ type: { id: 'bytes' }, convertToReact }),
        fields: { getByName: () => undefined },
      } as unknown as DataView;

      renderCell(bytesData, ['1024'], formatDataView, bytesFieldFromBrowserField);

      expect(screen.getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).toHaveTextContent('1KB');
      expect(convertToReact).toHaveBeenCalledWith(1024, expect.anything());
    });

    it('should apply the formatter to fields missing from the browser fields', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({
          type: { id: 'bytes' },
          convertToReact: () => '1KB',
        }),
        fields: { getByName: () => undefined },
      } as unknown as DataView;

      renderCell(bytesData, ['1024'], formatDataView);

      expect(screen.getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).toHaveTextContent('1KB');
    });

    it('should render the existing value when the formatter is blocked', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({ type: { id: 'custom' } }),
      } as unknown as DataView;

      renderCell(bytesData, ['1024'], formatDataView, bytesFieldFromBrowserField);

      expect(screen.queryByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).not.toBeInTheDocument();
      expect(screen.getByText('1024')).toBeInTheDocument();
    });

    const userNameData: EventFieldsData = {
      ...bytesData,
      field: 'user.name',
      name: 'user.name',
      type: 'string',
      values: ['Alice'],
      originalValue: ['Alice'],
    };
    const userNameFieldFromBrowserField: FieldSpec = {
      ...bytesFieldFromBrowserField,
      name: 'user.name',
      type: 'string',
    };

    it('should apply a text formatter to a field that opens a flyout', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({
          type: { id: 'string' },
          param: () => 'lower',
          convertToReact: () => 'alice',
        }),
        fields: { getByName: () => undefined },
      } as unknown as DataView;

      renderCell(userNameData, ['Alice'], formatDataView, userNameFieldFromBrowserField);

      expect(screen.getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).toHaveTextContent('alice');
    });

    it('should ignore a url formatter on a field that opens a flyout', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({
          type: { id: 'url' },
          param: (name: string) => (name === 'type' ? 'a' : undefined),
        }),
      } as unknown as DataView;

      renderCell(userNameData, ['Alice'], formatDataView, userNameFieldFromBrowserField);

      expect(screen.queryByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).not.toBeInTheDocument();
      expect(screen.getByText('Alice')).toBeInTheDocument();
    });

    it('should apply a url formatter on rule name in rule preview, where it does not open a flyout', () => {
      const ruleNameData: EventFieldsData = {
        ...bytesData,
        field: 'kibana.alert.rule.name',
        name: 'kibana.alert.rule.name',
        type: 'string',
        values: ['My rule'],
        originalValue: ['My rule'],
      };
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({
          type: { id: 'url' },
          param: (name: string) => (name === 'type' ? 'a' : undefined),
          convertToReact: () => 'formatted rule name',
        }),
        fields: { getByName: () => undefined },
      } as unknown as DataView;

      render(
        <TestProviders>
          <TableFieldValueCell
            scopeId={TableId.rulePreview}
            data={ruleNameData}
            eventId={eventId}
            fieldFromBrowserField={{
              ...bytesFieldFromBrowserField,
              name: 'kibana.alert.rule.name',
            }}
            values={['My rule']}
            ruleId="ruleId"
            hit={hit}
            formatDataView={formatDataView}
            flyoutType={flyoutType}
          />
        </TestProviders>
      );

      expect(screen.getByTestId(FLYOUT_FORMATTED_VALUE_TEST_ID)).toHaveTextContent(
        'formatted rule name'
      );
    });

    const referenceData: EventFieldsData = {
      ...bytesData,
      field: 'event.reference',
      name: 'event.reference',
      type: 'string',
      values: ['https://example.com/kb/1'],
      originalValue: ['https://example.com/kb/1'],
    };
    const referenceFieldFromBrowserField: FieldSpec = {
      ...bytesFieldFromBrowserField,
      name: 'event.reference',
      type: 'string',
    };

    it('should render event.reference as a link with a url formatter of link type', () => {
      const formatDataView = {
        getFormatterForFieldNoDefault: () => ({
          type: { id: 'url' },
          param: (name: string) => (name === 'type' ? 'a' : undefined),
        }),
      } as unknown as DataView;

      renderCell(
        referenceData,
        ['https://example.com/kb/1'],
        formatDataView,
        referenceFieldFromBrowserField
      );

      expect(screen.getByTestId(FLYOUT_FORMATTED_LINK_TEST_ID)).toHaveAttribute(
        'href',
        'https://example.com/kb/1'
      );
    });

    it('should render event.reference as plain text without a formatter', () => {
      renderCell(
        referenceData,
        ['https://example.com/kb/1'],
        undefined,
        referenceFieldFromBrowserField
      );

      expect(screen.queryByTestId(FLYOUT_FORMATTED_LINK_TEST_ID)).not.toBeInTheDocument();
      expect(screen.getByText('https://example.com/kb/1')).toBeInTheDocument();
    });
  });
});
