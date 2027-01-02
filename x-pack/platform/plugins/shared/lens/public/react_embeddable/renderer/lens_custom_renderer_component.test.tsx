/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type { LensRendererProps } from '@kbn/lens-common';
import { getLensApiMock, getLensComponentProps } from '../mocks';
import type { LensParentApi } from './types';

let lastGetParentApi: (() => Partial<LensParentApi>) | undefined;
let lastOnApiAvailable: ((api: unknown) => void) | undefined;

jest.mock('@kbn/embeddable-plugin/public', () => ({
  EmbeddableRenderer: (props: {
    getParentApi: () => Partial<LensParentApi>;
    onApiAvailable?: (api: unknown) => void;
  }) => {
    lastGetParentApi = props.getParentApi;
    lastOnApiAvailable = props.onApiAvailable;
    return null;
  },
}));

// Import after the mock so the component picks up the mocked EmbeddableRenderer
// eslint-disable-next-line @kbn/compat/import-order
import { LensRenderer } from './lens_custom_renderer_component';

describe('LensRenderer interactivity inheritance', () => {
  beforeEach(() => {
    lastGetParentApi = undefined;
  });

  it('forwards the parent viewMode$ and disableTriggers$ when no explicit overrides are provided', () => {
    const dashboardParentApi = {
      viewMode$: new BehaviorSubject('non-interactive'),
      disableTriggers$: new BehaviorSubject(true),
    };

    const props = getLensComponentProps({
      parentApi: dashboardParentApi,
    }) as unknown as LensRendererProps;

    render(<LensRenderer {...props} />);

    const parentApi = lastGetParentApi?.();
    expect(parentApi?.viewMode$).toBe(dashboardParentApi.viewMode$);
    expect(parentApi?.disableTriggers$).toBe(dashboardParentApi.disableTriggers$);
  });
});

describe('LensRenderer project routing', () => {
  beforeEach(() => {
    lastGetParentApi = undefined;
  });

  it('publishes the projectRouting prop to the embeddable', () => {
    const props = getLensComponentProps({
      projectRouting: '_alias:*',
    }) as unknown as LensRendererProps;

    render(<LensRenderer {...props} />);

    expect(lastGetParentApi?.().projectRouting$?.getValue()).toBe('_alias:*');
  });

  it('forwards the parent projectRouting$ over the prop', () => {
    const dashboardParentApi = { projectRouting$: new BehaviorSubject('_alias:_origin') };

    const props = getLensComponentProps({
      parentApi: dashboardParentApi,
      projectRouting: '_alias:*',
    }) as unknown as LensRendererProps;

    render(<LensRenderer {...props} />);

    expect(lastGetParentApi?.().projectRouting$).toBe(dashboardParentApi.projectRouting$);
  });
});

describe('LensRenderer attribute synchronization', () => {
  beforeEach(() => {
    lastGetParentApi = undefined;
    lastOnApiAvailable = undefined;
  });

  it('does not re-push unchanged initial attributes or overrides when lensApi resolves', () => {
    const mockLensApi = getLensApiMock({
      updateAttributes: jest.fn(),
      updateOverrides: jest.fn(),
      setDescription: jest.fn(),
    });
    const props = getLensComponentProps() as unknown as LensRendererProps;

    render(<LensRenderer {...props} />);

    const serialized = lastGetParentApi?.().getSerializedStateForChild?.('');
    expect(serialized).toMatchObject({
      attributes: expect.objectContaining({
        visualizationType: props.attributes.visualizationType,
      }),
    });

    act(() => {
      lastOnApiAvailable?.(mockLensApi);
    });

    expect(mockLensApi.updateAttributes).not.toHaveBeenCalled();
    expect(mockLensApi.updateOverrides).not.toHaveBeenCalled();
  });

  it('pushes updated attributes and overrides after mount when props change', () => {
    const mockLensApi = getLensApiMock({
      updateAttributes: jest.fn(),
      updateOverrides: jest.fn(),
      setDescription: jest.fn(),
    });
    const props = getLensComponentProps() as unknown as LensRendererProps;

    const { rerender } = render(<LensRenderer {...props} />);

    act(() => {
      lastOnApiAvailable?.(mockLensApi);
    });

    const nextAttributes = { ...props.attributes, title: 'Updated histogram' };
    const nextOverrides = { title: 'Override title' } as LensRendererProps['overrides'];

    rerender(<LensRenderer {...props} attributes={nextAttributes} overrides={nextOverrides} />);

    expect(mockLensApi.updateAttributes).toHaveBeenCalledTimes(1);
    expect(mockLensApi.updateAttributes).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Updated histogram' })
    );
    expect(mockLensApi.updateOverrides).toHaveBeenCalledTimes(1);
    expect(mockLensApi.updateOverrides).toHaveBeenCalledWith(nextOverrides);
  });
});
