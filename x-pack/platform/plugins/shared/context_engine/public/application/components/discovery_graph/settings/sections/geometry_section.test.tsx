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
  const { geometry } = settings;
  return (
    <div data-test-subj="contextDiscoveryGraphSettingsGeometryProbe">
      {geometry.borderWidths.group}|{geometry.borderWidths.type}|{geometry.borderWidths.ki}|
      {geometry.blobLobes}|{geometry.blobIrregularity}|{geometry.blobAngleJitter}|
      {geometry.blobRipples}|{geometry.blobSmoothness}|{geometry.blobSeed}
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

    const { geometry } = DEFAULT_DISCOVERY_GRAPH_SETTINGS;

    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryBlobBumps'), {
      target: { value: '8' },
    });
    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryBlobWobble'), {
      target: { value: '0.75' },
    });
    fireEvent.change(
      getRangeNumberInput('contextDiscoveryGraphSettingsGeometryBlobUnevenSpacing'),
      { target: { value: '0.25' } }
    );
    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryBlobEdgeRipples'), {
      target: { value: '0.4' },
    });
    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsGeometryBlobSmoothness'), {
      target: { value: '1.25' },
    });
    fireEvent.change(screen.getByTestId('contextDiscoveryGraphSettingsGeometryBlobSeed'), {
      target: { value: '42' },
    });

    const probe = screen.getByTestId('contextDiscoveryGraphSettingsGeometryProbe');
    expect(probe).toHaveTextContent('8|0.75|0.25|0.4|1.25|42');
    expect(probe).toHaveTextContent(
      `${geometry.borderWidths.group}|${geometry.borderWidths.type}|${geometry.borderWidths.ki}`
    );
  });

  it('sets blobSeed from shuffle to a random integer from 0 through 9999', () => {
    const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.4242);

    renderGeometrySection();
    openBlobShapeAccordion();

    fireEvent.click(screen.getByTestId('contextDiscoveryGraphSettingsGeometryBlobShuffle'));

    const probe = screen.getByTestId('contextDiscoveryGraphSettingsGeometryProbe');
    expect(probe).toHaveTextContent('4242');

    randomSpy.mockRestore();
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
      expect.objectContaining({
        seed: 'preview',
        blobLobes: initialSettings.geometry.blobLobes,
        blobIrregularity: initialSettings.geometry.blobIrregularity,
        blobAngleJitter: initialSettings.geometry.blobAngleJitter,
        blobRipples: initialSettings.geometry.blobRipples,
        blobSmoothness: initialSettings.geometry.blobSmoothness,
        blobSeed: initialSettings.geometry.blobSeed,
      })
    );
  });
});
