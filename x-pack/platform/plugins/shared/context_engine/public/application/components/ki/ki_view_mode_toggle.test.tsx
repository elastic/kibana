/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../common/telemetry';
import { KiViewModeToggle, type KiViewMode } from './ki_view_mode_toggle';

const listEbt = getEbtProps({
  element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
  action: CONTEXT_ENGINE_UI_EBT.action.listKi.VIEW_MODE_LIST,
});
const graphEbt = getEbtProps({
  element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
  action: CONTEXT_ENGINE_UI_EBT.action.listKi.VIEW_MODE_GRAPH,
});

const renderToggle = ({
  viewMode = 'list',
  onViewModeChange = jest.fn(),
}: {
  viewMode?: KiViewMode;
  onViewModeChange?: (viewMode: KiViewMode) => void;
} = {}) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <KiViewModeToggle viewMode={viewMode} onViewModeChange={onViewModeChange} />
      </EuiProvider>
    </I18nProvider>
  );

describe('KiViewModeToggle', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('marks the current view mode as pressed', () => {
    renderToggle({ viewMode: 'graph' });

    expect(screen.getByTestId('contextListKiViewMode-list')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('contextListKiViewMode-graph')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('calls onViewModeChange when switching to graph', () => {
    const onViewModeChange = jest.fn();
    renderToggle({ viewMode: 'list', onViewModeChange });

    fireEvent.click(screen.getByTestId('contextListKiViewMode-graph'));

    expect(onViewModeChange).toHaveBeenCalledWith('graph');
  });

  it('calls onViewModeChange when switching to list', () => {
    const onViewModeChange = jest.fn();
    renderToggle({ viewMode: 'graph', onViewModeChange });

    fireEvent.click(screen.getByTestId('contextListKiViewMode-list'));

    expect(onViewModeChange).toHaveBeenCalledWith('list');
  });

  it('spreads EBT click attributes on each view mode option', () => {
    renderToggle();

    expect(screen.getByTestId('contextListKiViewMode-list')).toHaveAttribute(
      'data-ebt-element',
      listEbt['data-ebt-element']
    );
    expect(screen.getByTestId('contextListKiViewMode-list')).toHaveAttribute(
      'data-ebt-action',
      listEbt['data-ebt-action']
    );
    expect(screen.getByTestId('contextListKiViewMode-graph')).toHaveAttribute(
      'data-ebt-element',
      graphEbt['data-ebt-element']
    );
    expect(screen.getByTestId('contextListKiViewMode-graph')).toHaveAttribute(
      'data-ebt-action',
      graphEbt['data-ebt-action']
    );
  });
});
