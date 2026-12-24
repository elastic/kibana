/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect } from 'react';
import ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import { act } from '@testing-library/react';
import type { RenderingService } from '@kbn/core-rendering-browser';
import { mountReactRoot } from './mount_react_root';

jest.mock('react-dom/client', () => {
  const actual = jest.requireActual<typeof import('react-dom/client')>('react-dom/client');
  return {
    ...actual,
    createRoot: jest.fn(actual.createRoot),
  };
});

describe('mountReactRoot', () => {
  let targetElement: HTMLDivElement;

  const createRenderingMock = (): Pick<RenderingService, 'addContext'> => ({
    addContext: jest.fn((node) => <div data-test-context="kibana">{node}</div>),
  });

  beforeEach(() => {
    jest.mocked(createRoot).mockClear();
    targetElement = document.createElement('div');
    document.body.appendChild(targetElement);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    targetElement.remove();
  });

  it('mounts with createRoot by default, wraps via rendering.addContext, and unmounts cleanly', () => {
    const legacyRenderSpy = jest.spyOn(ReactDOM, 'render');
    const legacyUnmountSpy = jest.spyOn(ReactDOM, 'unmountComponentAtNode');
    const rendering = createRenderingMock();
    const onCleanup = jest.fn();

    const SampleApp = () => {
      useEffect(() => onCleanup, []);
      return <span>hello concurrent</span>;
    };

    let unmount!: () => void;
    act(() => {
      unmount = mountReactRoot(targetElement, <SampleApp />, rendering);
    });

    expect(createRoot).toHaveBeenCalledWith(targetElement);
    expect(legacyRenderSpy).not.toHaveBeenCalled();
    expect(rendering.addContext).toHaveBeenCalledTimes(1);
    expect(targetElement.querySelector('[data-test-context="kibana"]')?.textContent).toBe(
      'hello concurrent'
    );

    act(() => {
      unmount();
    });

    expect(legacyUnmountSpy).not.toHaveBeenCalled();
    expect(onCleanup).toHaveBeenCalledTimes(1);
    expect(targetElement.innerHTML).toBe('');
  });

  it('falls back to legacy ReactDOM.render when concurrent is false and unmounts cleanly', () => {
    const legacyRenderSpy = jest.spyOn(ReactDOM, 'render');
    const legacyUnmountSpy = jest.spyOn(ReactDOM, 'unmountComponentAtNode');
    const rendering = createRenderingMock();
    const onCleanup = jest.fn();

    const SampleApp = () => {
      useEffect(() => onCleanup, []);
      return <span>hello legacy</span>;
    };

    let unmount!: () => void;
    act(() => {
      unmount = mountReactRoot(targetElement, <SampleApp />, rendering, { concurrent: false });
    });

    expect(createRoot).not.toHaveBeenCalled();
    expect(legacyRenderSpy).toHaveBeenCalledTimes(1);
    expect(rendering.addContext).toHaveBeenCalledTimes(1);
    expect(targetElement.querySelector('[data-test-context="kibana"]')?.textContent).toBe(
      'hello legacy'
    );

    act(() => {
      unmount();
    });

    expect(legacyUnmountSpy).toHaveBeenCalledWith(targetElement);
    expect(onCleanup).toHaveBeenCalledTimes(1);
    expect(targetElement.innerHTML).toBe('');
  });
});
