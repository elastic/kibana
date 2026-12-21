/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import { MetricVisValue } from './metric_value';
import type { MetricOptions, MetricStyle, VisParams } from '../../common/types';
import { LabelPosition } from '../../common/constants';

const baseMetric: MetricOptions = {
  label: 'Foo',
  value: 'foo',
  lightText: false,
  rowIndex: 0,
  colIndex: 0,
};
const font: MetricStyle = {
  spec: { fontSize: '12px' },

  /* stylelint-disable */
  type: 'style',
  css: '',
  bgColor: false,
  labelColor: false,
  /* stylelint-enable */
};

const labelConfig: VisParams['metric']['labels'] = {
  show: true,
  position: LabelPosition.BOTTOM,
  style: { spec: {}, type: 'style', css: '' },
};

describe('MetricVisValue', () => {
  it('should be wrapped in button if having a click listener', () => {
    renderWithEuiTheme(
      <MetricVisValue
        style={font}
        metric={baseMetric}
        onFilter={() => {}}
        colorFullBackground={false}
        labelConfig={labelConfig}
      />
    );

    expect(screen.getByTestId('metric_value_button')).toBeInTheDocument();
  });

  it('should not be wrapped in button without having a click listener', () => {
    renderWithEuiTheme(
      <MetricVisValue
        style={font}
        metric={baseMetric}
        colorFullBackground={false}
        labelConfig={labelConfig}
      />
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('should add -isfilterable class if onFilter is provided', () => {
    const onFilter = jest.fn();
    renderWithEuiTheme(
      <MetricVisValue
        style={font}
        metric={baseMetric}
        onFilter={onFilter}
        colorFullBackground={false}
        labelConfig={labelConfig}
      />
    );
    fireEvent.click(screen.getByTestId('metric_value_button'));
    expect(screen.getByTestId('metric_value').parentElement).toHaveClass(
      'legacyMtrVis__container-isfilterable'
    );
  });

  it('should not add -isfilterable class if onFilter is not provided', () => {
    renderWithEuiTheme(
      <MetricVisValue
        style={font}
        metric={baseMetric}
        colorFullBackground={false}
        labelConfig={labelConfig}
      />
    );
    fireEvent.click(screen.getByTestId('metric_value'));
    expect(screen.getByTestId('metric_value').parentElement).not.toHaveClass(
      'legacyMtrVis__container-isfilterable'
    );
  });

  it('should call onFilter callback if provided', () => {
    const onFilter = jest.fn();
    renderWithEuiTheme(
      <MetricVisValue
        style={font}
        metric={baseMetric}
        onFilter={onFilter}
        colorFullBackground={false}
        labelConfig={labelConfig}
      />
    );
    fireEvent.click(screen.getByTestId('metric_value_button'));
    expect(onFilter).toHaveBeenCalled();
  });

  it('should add correct class name if colorFullBackground is true', () => {
    renderWithEuiTheme(
      <MetricVisValue
        style={font}
        metric={baseMetric}
        onFilter={() => {}}
        colorFullBackground={true}
        labelConfig={labelConfig}
      />
    );
    expect(screen.getByTestId('metric_value').parentElement).toHaveClass(
      'legacyMtrVis__container-isfull'
    );
  });
});
