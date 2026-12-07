/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../defaults';
import { DiscoveryGraphSettingsProvider, useDiscoveryGraphSettings } from '../settings_context';
import { GeometrySection } from './geometry_section';

const getRangeNumberInput = (testSubj: string): HTMLElement => {
  const numberInput = screen
    .getAllByTestId(testSubj)
    .find((input) => input.getAttribute('type') === 'number');
  if (!numberInput) {
    throw new Error(`Missing number input for ${testSubj}`);
  }
  return numberInput;
};

const mockGetShapePath = jest.fn<string, [string, { seed?: string }?]>(() => 'M 0 0');

jest.mock('../../graph/shapes/shape_path', () => ({
  getShapePath: (shape: string, options?: { seed?: string }) => mockGetShapePath(shape, options),
}));

const SettingsProbe = (): React.ReactElement => {
  const { settings } = useDiscoveryGraphSettings();
  return (
    <div data-test-subj="contextDiscoveryGraphSettingsGeometryProbe">
      {settings.geometry.borderWidths.group}|{settings.geometry.borderWidths.type}|
      {settings.geometry.borderWidths.ki}|{settings.geometry.blobLobes}|
      {settings.geometry.blobIrregularity}
    </div>
  );
};

const renderGeometrySection = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphSettingsProvider>
          <GeometrySection />
          <SettingsProbe />
        </DiscoveryGraphSettingsProvider>
      </I18nProvider>
    </EuiProvider>
  );

const getBlobShapeAccordionToggle = (): HTMLElement => {
  const accordion = screen.getByTestId('contextDiscoveryGraphSettingsGeometryBlobShapeAccordion');
  const toggle = accordion.querySelector<HTMLButtonElement>('button[aria-expanded]');
  if (!toggle) {
    throw new Error('Missing blob shape accordion toggle');
  }
  return toggle;
};

const openBlobShapeAccordion = (): void => {
  expect(getBlobShapeAccordionToggle()).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(getBlobShapeAccordionToggle());
  expect(getBlobShapeAccordionToggle()).toHaveAttribute('aria-expanded', 'true');
};

describe('GeometrySection', () => {
  beforeEach(() => {
    mockGetShapePath.mockClear();
  });

  it('updates border width per level in settings when the range changes', () => {
    renderGeometrySection();

    expect(screen.getByTestId('contextDiscoveryGraphSettingsGeometryProbe')).toHaveTextContent(
      `${DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry.borderWidths.group}|${DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry.borderWidths.type}|${DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry.borderWidths.ki}`
    );

    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryGroupBorderWidth'), {
      target: { value: '3' },
    });
    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryTypeBorderWidth'), {
      target: { value: '2' },
    });
    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryKiBorderWidth'), {
      target: { value: '0.5' },
    });

    const probe = screen.getByTestId('contextDiscoveryGraphSettingsGeometryProbe');
    expect(probe).toHaveTextContent('3|2|0.5');
  });

  it('keeps blob shape controls hidden until the nested accordion opens and then updates geometry', () => {
    renderGeometrySection();
    openBlobShapeAccordion();

    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryBlobLobes'), {
      target: { value: '8' },
    });
    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryBlobIrregularity'), {
      target: { value: '0.75' },
    });

    const probe = screen.getByTestId('contextDiscoveryGraphSettingsGeometryProbe');
    expect(probe).toHaveTextContent('8');
    expect(probe).toHaveTextContent('0.75');
  });

  it('requests a stable blob preview path when a level shape is blob', () => {
    const initialSettings = {
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      geometry: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
        shapes: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry.shapes,
          group: 'blob' as const,
        },
      },
    };

    render(
      <EuiProvider>
        <I18nProvider>
          <DiscoveryGraphSettingsProvider initialSettings={initialSettings}>
            <GeometrySection />
          </DiscoveryGraphSettingsProvider>
        </I18nProvider>
      </EuiProvider>
    );

    expect(mockGetShapePath).toHaveBeenCalledWith(
      'blob',
      expect.objectContaining({ seed: 'preview' })
    );
  });
});
