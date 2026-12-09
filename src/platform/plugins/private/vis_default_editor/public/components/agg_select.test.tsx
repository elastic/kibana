/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import type { IAggType } from '@kbn/data-plugin/public';
import type { DataView } from '@kbn/data-views-plugin/public';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';

import { DefaultEditorAggSelect } from './agg_select';
import { AGG_TYPE_ACTION_KEYS } from './agg_params_state';
import type { ComboBoxGroupedOptions } from '../utils';

const sumAgg = { name: 'sum', title: 'Sum' } as IAggType;
const aggTypeOptions = [{ label: 'Sum', target: sumAgg }] as ComboBoxGroupedOptions<IAggType>;

describe('DefaultEditorAggSelect', () => {
  const onChangeAggType = jest.fn();
  const setValue = jest.fn();

  const renderComponent = (props: Partial<React.ComponentProps<typeof DefaultEditorAggSelect>>) =>
    render(
      <I18nProvider>
        <KibanaContextProvider services={{ docLinks: { links: { aggs: {} } } }}>
          <DefaultEditorAggSelect
            id="1"
            indexPattern={{ title: 'logs' } as DataView}
            aggTypeOptions={aggTypeOptions}
            showValidation={false}
            isSubAggregation={false}
            value={undefined as unknown as IAggType}
            onChangeAggType={onChangeAggType}
            setValue={setValue}
            {...props}
          />
        </KibanaContextProvider>
      </I18nProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should not show an error before validation is requested', () => {
    renderComponent({});

    expect(screen.queryByText('Please select an aggregation.')).not.toBeInTheDocument();
  });

  it('should show a descriptive error when nothing is selected and validation is requested', () => {
    renderComponent({ showValidation: true });

    expect(screen.getByText('Please select an aggregation.')).toBeInTheDocument();
  });

  it('should not mark the field as touched on its own when nothing is selected', () => {
    renderComponent({});

    expect(onChangeAggType).not.toHaveBeenCalledWith({
      type: AGG_TYPE_ACTION_KEYS.TOUCHED,
      payload: true,
    });
  });

  it('should show a descriptive error when the search text does not match a selection', () => {
    renderComponent({ showValidation: true, value: sumAgg });

    fireEvent.change(screen.getByTestId('comboBoxSearchInput'), { target: { value: 'S' } });

    expect(screen.getByText('Please select a valid aggregation.')).toBeInTheDocument();
    expect(screen.queryByText('Please select an aggregation.')).not.toBeInTheDocument();
  });

  it('should not mark the field as touched while the user is typing', () => {
    renderComponent({ value: sumAgg });

    fireEvent.change(screen.getByTestId('comboBoxSearchInput'), { target: { value: 'S' } });

    expect(onChangeAggType).not.toHaveBeenCalledWith({
      type: AGG_TYPE_ACTION_KEYS.TOUCHED,
      payload: true,
    });
  });

  it('should not stack descriptive messages on top of an existing error', () => {
    renderComponent({ showValidation: true, aggError: 'Some agg error' });

    expect(screen.getByText('Some agg error')).toBeInTheDocument();
    expect(screen.queryByText('Please select an aggregation.')).not.toBeInTheDocument();
  });
});
