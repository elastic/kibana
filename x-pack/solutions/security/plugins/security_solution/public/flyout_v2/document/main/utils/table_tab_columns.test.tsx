/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { EuiTableFieldDataColumnType } from '@elastic/eui';
import type { BrowserFields } from '@kbn/securitysolution-timeline-common';
import type { TimelineEventsDetailsItem } from '@kbn/securitysolution-timeline-search-strategy';
import { buildDataTableRecord } from '@kbn/discover-utils';
import type { EsHitRecord } from '@kbn/discover-utils';
import { getTableTabColumns } from './table_tab_columns';
import { FLYOUT_TABLE_PIN_ACTION_TEST_ID } from '../../../shared/components/test_ids';
import { TableFieldNameCell } from '../../../shared/components/table_field_name_cell';
import { TableFieldValueCell } from '../../../shared/components/table_field_value_cell';
import type { CellActionRenderer } from '../../../shared/components/cell_actions';
import { FLYOUT_TYPE } from '../../../../common/lib/telemetry';

jest.mock('../../../shared/components/table_field_name_cell', () => ({
  TableFieldNameCell: jest.fn(() => <div data-test-subj="nameCell" />),
}));
jest.mock('../../../shared/components/table_field_value_cell', () => ({
  TableFieldValueCell: jest.fn(() => <div data-test-subj="valueCell" />),
}));

type Column = EuiTableFieldDataColumnType<TimelineEventsDetailsItem>;

const hit = buildDataTableRecord({ _id: '1', _index: 'index', fields: {} } as EsHitRecord);
const hostNameSpec = { name: 'host.name', type: 'string' };
const browserFields = {
  host: { fields: { 'host.name': hostNameSpec } },
} as unknown as BrowserFields;

const onTogglePinned = jest.fn();
const getLinkValue = jest.fn();
const renderFlyoutLink = jest.fn();
const renderCellActions: jest.MockedFunction<CellActionRenderer> = jest.fn(({ children }) => (
  <div data-test-subj="cellActions">{children}</div>
));

const getColumns = () =>
  getTableTabColumns({
    flyoutType: FLYOUT_TYPE.DOCUMENT,
    browserFields,
    eventId: 'event-id',
    scopeId: 'scope-id',
    getLinkValue,
    ruleId: 'rule-id',
    onTogglePinned,
    renderCellActions,
    hit,
    renderFlyoutLink,
  }) as Column[];

const data = {
  field: 'host.name',
  category: 'host',
  values: ['my-host'],
  originalValue: ['my-host'],
  isObjectArray: false,
  type: 'string',
} as unknown as TimelineEventsDetailsItem;

const renderCell = (column: Column, value: unknown) =>
  render(<>{column.render?.(value, data) as ReactNode}</>);

describe('getTableTabColumns', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the pin, field and value columns', () => {
    expect(getColumns().map((c) => c.field)).toEqual(['isPinned', 'field', 'values']);
  });

  it.each([
    [false, 'Pin', 'pin', 'flyout_table__pinAction'],
    [true, 'Unpin', 'unpin', 'flyout_table__unPinAction'],
  ])(
    'renders the pin action for isPinned=%s and toggles it',
    (isPinned, label, action, className) => {
      const [pinColumn] = getColumns();
      const { getByTestId } = renderCell(pinColumn, isPinned);

      const button = getByTestId(FLYOUT_TABLE_PIN_ACTION_TEST_ID);
      expect(button).toHaveAttribute('aria-label', label);
      expect(button).toHaveClass(className);

      fireEvent.click(button);
      expect(onTogglePinned).toHaveBeenCalledWith('host.name', action);
    }
  );

  it('renders the field name cell with the field data type', () => {
    const [, fieldColumn] = getColumns();
    const { getByTestId } = renderCell(fieldColumn, 'host.name');

    expect(getByTestId('nameCell')).toBeInTheDocument();
    expect((TableFieldNameCell as unknown as jest.Mock).mock.calls[0][0]).toEqual({
      dataType: 'string',
      field: 'host.name',
    });
  });

  it('wraps the value cell with the cell actions and forwards the browser field', () => {
    const [, , valueColumn] = getColumns();
    const { getByTestId } = renderCell(valueColumn, ['my-host']);

    expect(getByTestId('cellActions')).toContainElement(getByTestId('valueCell'));
    expect(renderCellActions).toHaveBeenCalledWith(
      expect.objectContaining({ field: 'host.name', value: ['my-host'], scopeId: 'scope-id' })
    );
    expect((TableFieldValueCell as unknown as jest.Mock).mock.calls[0][0]).toEqual({
      scopeId: 'scope-id',
      data,
      eventId: 'event-id',
      fieldFromBrowserField: hostNameSpec,
      getLinkValue,
      ruleId: 'rule-id',
      values: ['my-host'],
      hit,
      renderFlyoutLink,
      flyoutType: 'document',
    });
  });

  it('passes an undefined browser field when the field is not in the browser fields', () => {
    const [, , valueColumn] = getColumns();
    render(
      <>
        {
          valueColumn.render?.(['x'], {
            ...data,
            field: 'unknown.field',
          }) as ReactNode
        }
      </>
    );

    expect(
      (TableFieldValueCell as unknown as jest.Mock).mock.calls[0][0].fieldFromBrowserField
    ).toBeUndefined();
  });
});
