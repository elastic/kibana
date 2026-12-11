/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient } from '@kbn/core/public';
import type { Storage } from '@kbn/kibana-utils-browser';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { LegacyMetricsToggle } from './metrics_tab';

const createStorage = (useDynamicMetrics?: boolean) =>
  ({
    get: jest.fn().mockReturnValue(useDynamicMetrics),
    set: jest.fn(),
  }) as unknown as Storage;

const createUiSettings = (enabled: boolean) =>
  ({
    get: jest.fn().mockReturnValue(enabled),
  }) as unknown as IUiSettingsClient;

describe('LegacyMetricsToggle', () => {
  it('shows only the new metrics experience when the advanced setting is disabled', () => {
    render(
      <LegacyMetricsToggle
        legacyMetrics={<div>Legacy metrics</div>}
        metrics={<div>New metrics</div>}
        storage={createStorage(false)}
        uiSettings={createUiSettings(false)}
        preferenceKey="service:checkout"
      />
    );

    expect(screen.getByText('New metrics')).toBeInTheDocument();
    expect(screen.queryByText('Legacy metrics')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('does not show a legacy toggle when no legacy experience exists', () => {
    render(
      <LegacyMetricsToggle
        metrics={<div>New metrics</div>}
        storage={createStorage(false)}
        uiSettings={createUiSettings(true)}
        preferenceKey="service-group:all"
      />
    );

    expect(screen.getByText('New metrics')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('defaults dynamic metrics to off when the legacy toggle is enabled', () => {
    const storage = createStorage();
    render(
      <LegacyMetricsToggle
        legacyMetrics={<div>Legacy metrics</div>}
        metrics={<div>New metrics</div>}
        storage={storage}
        uiSettings={createUiSettings(true)}
        preferenceKey="service:checkout"
      />
    );

    expect(screen.getByRole('switch')).not.toBeChecked();
    expect(screen.getByText('Legacy metrics')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch'));
    expect(storage.set).toHaveBeenCalledWith(
      'observability:metricsTabs:useDynamicMetrics:service:checkout',
      true
    );
    expect(screen.getByText('New metrics')).toBeInTheDocument();
  });

  it('restores a stored dynamic metrics selection', () => {
    render(
      <LegacyMetricsToggle
        legacyMetrics={<div>Legacy metrics</div>}
        metrics={<div>New metrics</div>}
        storage={createStorage(true)}
        uiSettings={createUiSettings(true)}
        preferenceKey="host:web-01"
      />
    );

    expect(screen.getByRole('switch')).toBeChecked();
    expect(screen.getByText('New metrics')).toBeInTheDocument();
  });

  it('renders toolbar controls alongside the dynamic metrics toggle', () => {
    render(
      <LegacyMetricsToggle
        legacyMetrics={<div>Legacy metrics</div>}
        metrics={<div>New metrics</div>}
        storage={createStorage(true)}
        uiSettings={createUiSettings(true)}
        preferenceKey="service:checkout"
        toolbarControls={<div>Environment selector</div>}
      />
    );

    expect(screen.getByText('Environment selector')).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeInTheDocument();
  });

  it('renders toolbar controls without the toggle when legacy metrics are disabled', () => {
    render(
      <LegacyMetricsToggle
        legacyMetrics={<div>Legacy metrics</div>}
        metrics={<div>New metrics</div>}
        storage={createStorage(false)}
        uiSettings={createUiSettings(false)}
        preferenceKey="service:checkout"
        toolbarControls={<div>Environment selector</div>}
      />
    );

    expect(screen.getByText('Environment selector')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.getByText('New metrics')).toBeInTheDocument();
  });

  it('reads independent defaults for each preference key', () => {
    const storage = {
      get: jest.fn((key: string) =>
        key.endsWith('service:checkout') ? true : key.endsWith('service:payments') ? false : true
      ),
      set: jest.fn(),
    } as unknown as Storage;

    const { rerender } = render(
      <LegacyMetricsToggle
        key="checkout"
        legacyMetrics={<div>Legacy metrics</div>}
        metrics={<div>New metrics</div>}
        storage={storage}
        uiSettings={createUiSettings(true)}
        preferenceKey="service:checkout"
      />
    );

    expect(screen.getByText('New metrics')).toBeInTheDocument();

    rerender(
      <LegacyMetricsToggle
        key="payments"
        legacyMetrics={<div>Legacy metrics</div>}
        metrics={<div>New metrics</div>}
        storage={storage}
        uiSettings={createUiSettings(true)}
        preferenceKey="service:payments"
      />
    );

    expect(screen.getByText('Legacy metrics')).toBeInTheDocument();
  });
});
