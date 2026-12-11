/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { StreamsFlyoutChartPanel } from './flyout_chart_panel';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    core: {
      application: {
        navigateToApp: jest.fn(),
        currentAppId$: { subscribe: jest.fn() },
      },
    },
  }),
}));

jest.mock('@kbn/presentation-util-plugin/public', () => ({
  LazyDashboardPicker: () => null,
  withSuspense: (component: unknown) => component,
}));

// PresentationPanel reads `componentInternalApi.setVisibility` while rendering,
// including when the panel is not a fetch-on-visible embeddable.
jest.mock('@kbn/embeddable-plugin/public', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    EmbeddableRendererContext: ReactActual.createContext(undefined),
    EmbeddableStateTransfer: class {},
    PresentationPanel: ({
      componentInternalApi,
      componentProps,
    }: {
      componentInternalApi: { setVisibility: (isVisible: boolean) => void };
      componentProps?: { children?: React.ReactNode };
    }) => {
      const setVisibility = componentInternalApi.setVisibility;
      return (
        <div data-test-subj="presentationPanelProbe" data-has-set-visibility={typeof setVisibility}>
          {componentProps?.children}
        </div>
      );
    },
  };
});

describe('StreamsFlyoutChartPanel', () => {
  it('renders chart content without reading setVisibility from an undefined panel api', () => {
    render(
      <StreamsFlyoutChartPanel
        id="cpu"
        title="CPU utilization"
        notifications={{ toasts: { addDanger: jest.fn() } } as never}
      >
        <span>chart body</span>
      </StreamsFlyoutChartPanel>
    );

    expect(screen.getByText('chart body')).toBeInTheDocument();
    expect(screen.getByTestId('presentationPanelProbe')).toHaveAttribute(
      'data-has-set-visibility',
      'function'
    );
  });
});
