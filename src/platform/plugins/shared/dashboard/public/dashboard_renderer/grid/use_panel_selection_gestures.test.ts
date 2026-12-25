/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type React from 'react';
import { BehaviorSubject } from 'rxjs';
import { fireEvent, renderHook } from '@testing-library/react';
import type { ViewMode } from '@kbn/presentation-publishing';
import type { DefaultEmbeddableApi } from '@kbn/embeddable-plugin/public';
import { initializeTrackPanel } from '../../dashboard_api/track_panel';
import type { DashboardChildren } from '../../dashboard_api/layout_manager/types';
import { usePanelSelectionGestures } from './use_panel_selection_gestures';

let mockDashboardApi: ReturnType<typeof initializeTrackPanel>['api'];

jest.mock('../../dashboard_api/use_dashboard_api', () => ({
  useDashboardApi: () => mockDashboardApi,
}));

// Ctrl is the selection modifier on every platform except macOS
jest.mock('@kbn/shared-ux-utility', () => ({
  ...jest.requireActual('@kbn/shared-ux-utility'),
  isMac: false,
}));

jest.mock('@kbn/grid-layout', () => ({
  startAutoScroll: jest.fn(),
  stopAutoScroll: jest.fn(),
  handleAutoscroll: jest.fn(),
}));

jest.mock('@kbn/core-chrome-layout-utils', () => ({
  getScrollContainer: () => document.documentElement,
  getScrollPosition: () => 0,
}));

const PANEL_IDS = ['panel1', 'panel2', 'panel3'] as const;

const createElement = (parent: HTMLElement, tagName = 'div', attributes = {}) => {
  const element = document.createElement(tagName);
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, String(value)));
  parent.appendChild(element);
  return element;
};

const setBoundingRect = (
  element: HTMLElement,
  { left, top, right, bottom }: { left: number; top: number; right: number; bottom: number }
) => {
  element.getBoundingClientRect = () =>
    ({
      left,
      top,
      right,
      bottom,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    }) as DOMRect;
};

const click = (target: Element, { ctrlKey = false, clientX = 0, clientY = 0 } = {}) => {
  const init = { button: 0, ctrlKey, clientX, clientY };
  fireEvent.mouseDown(target, init);
  fireEvent.mouseUp(target, init);
  fireEvent.click(target, init);
};

describe('usePanelSelectionGestures', () => {
  let cleanupTrackPanel: () => void;
  let root: HTMLElement;
  let panels: Record<(typeof PANEL_IDS)[number], HTMLElement>;
  let panelContent: HTMLElement;
  let panelButton: HTMLElement;
  let outside: HTMLElement;
  let portal: HTMLElement;
  let input: HTMLInputElement;
  let onPanelContentClick: jest.Mock;
  let onPanelButtonClick: jest.Mock;

  const getSelection = () => mockDashboardApi.selectedPanelIds$.value;

  const renderGestures = ({
    enabled = true,
    unmountedPanelIds = [],
  }: { enabled?: boolean; unmountedPanelIds?: string[] } = {}) => {
    const layoutRef = { current: root } as React.RefObject<HTMLDivElement>;
    const panelRefs = {
      current: Object.fromEntries([
        ...Object.entries(panels).map(([id, element]) => [id, { current: element }]),
        ...unmountedPanelIds.map((id) => [id, { current: null }]),
      ]),
    } as React.MutableRefObject<{ [panelId: string]: React.Ref<HTMLDivElement> }>;
    return renderHook(() => usePanelSelectionGestures({ layoutRef, panelRefs, enabled }));
  };

  beforeEach(() => {
    const children$ = new BehaviorSubject<DashboardChildren>(
      Object.fromEntries(
        PANEL_IDS.map((uuid) => [uuid, { uuid, type: 'testPanelType' } as DefaultEmbeddableApi])
      )
    );
    const { api, cleanup } = initializeTrackPanel(
      async () => undefined,
      children$,
      new BehaviorSubject<ViewMode>('edit')
    );
    mockDashboardApi = api;
    cleanupTrackPanel = cleanup;

    root = createElement(document.body);
    panels = {
      panel1: createElement(root),
      panel2: createElement(root),
      panel3: createElement(root),
    };
    setBoundingRect(panels.panel1, { left: 0, top: 0, right: 100, bottom: 100 });
    setBoundingRect(panels.panel2, { left: 200, top: 0, right: 300, bottom: 100 });
    setBoundingRect(panels.panel3, { left: 0, top: 200, right: 100, bottom: 300 });

    onPanelContentClick = jest.fn();
    panelContent = createElement(panels.panel1);
    panelContent.addEventListener('click', onPanelContentClick);

    onPanelButtonClick = jest.fn();
    panelButton = createElement(panels.panel1, 'button');
    panelButton.addEventListener('click', onPanelButtonClick);

    outside = createElement(document.body);
    portal = createElement(createElement(document.body, 'div', { 'data-euiportal': true }));
    input = createElement(document.body, 'input') as HTMLInputElement;
  });

  afterEach(() => {
    cleanupTrackPanel();
    document.body.innerHTML = '';
  });

  describe('without a selection', () => {
    it('lets a plain click reach the panel content without selecting anything', () => {
      renderGestures();

      click(panelContent);

      expect(onPanelContentClick).toHaveBeenCalledTimes(1);
      expect(getSelection()).toEqual([]);
    });

    it('toggles a panel on Ctrl+click and keeps the click from the panel content', () => {
      renderGestures();

      click(panelContent, { ctrlKey: true });

      expect(getSelection()).toEqual(['panel1']);
      expect(onPanelContentClick).not.toHaveBeenCalled();
    });

    it('leaves Ctrl+click on a button inside a panel to the button', () => {
      renderGestures();

      click(panelButton, { ctrlKey: true });

      expect(onPanelButtonClick).toHaveBeenCalledTimes(1);
      expect(getSelection()).toEqual([]);
    });

    it('does nothing when selection is disabled', () => {
      renderGestures({ enabled: false });

      click(panelContent, { ctrlKey: true });

      expect(getSelection()).toEqual([]);
      expect(onPanelContentClick).toHaveBeenCalledTimes(1);
    });

    it('leaves Ctrl+A to the browser', () => {
      renderGestures();

      const notPrevented = fireEvent.keyDown(document, { key: 'a', ctrlKey: true });

      expect(notPrevented).toBe(true);
      expect(getSelection()).toEqual([]);
    });
  });

  describe('in selection mode', () => {
    beforeEach(() => {
      mockDashboardApi.togglePanelSelection('panel1');
    });

    it('toggles a panel on plain click and keeps the click from the panel content', () => {
      renderGestures();

      click(panels.panel2);
      expect(getSelection()).toEqual(['panel1', 'panel2']);

      click(panelContent);
      expect(getSelection()).toEqual(['panel2']);
      expect(onPanelContentClick).not.toHaveBeenCalled();
    });

    it('treats a Ctrl+Shift drag as a rectangle selection when a panel is already selected', () => {
      const onPanelContentMouseDown = jest.fn();
      panelContent.addEventListener('mousedown', onPanelContentMouseDown);
      const { result } = renderGestures();
      const init = { button: 0, ctrlKey: true, shiftKey: true };

      const notPrevented = fireEvent.mouseDown(panelContent, { ...init, clientX: 50, clientY: 50 });
      fireEvent.mouseMove(document, { ...init, clientX: 250, clientY: 60 });
      expect(result.current.marqueeRect).toEqual({ left: 50, top: 50, right: 250, bottom: 60 });
      fireEvent.mouseUp(document, { ...init, clientX: 250, clientY: 60 });

      expect(notPrevented).toBe(false);
      expect(onPanelContentMouseDown).not.toHaveBeenCalled();
      expect(getSelection()).toEqual(['panel1', 'panel2']);
    });

    it('clears the selection on a click on the grid background', () => {
      renderGestures();

      click(root);

      expect(getSelection()).toEqual([]);
    });

    it('clears the selection on a click outside the grid', () => {
      renderGestures();

      click(outside);

      expect(getSelection()).toEqual([]);
    });

    it('keeps the selection on clicks inside portals, panel flyouts and the toolbar', () => {
      const toolbar = createElement(document.body, 'div', {
        'data-test-subj': 'dashboardSelectedPanelsToolbar',
      });
      const pushFlyoutButton = createElement(
        createElement(document.body, 'div', { class: 'kbnPresentationLazyFlyout' }),
        'button'
      );
      renderGestures();

      click(portal);
      click(toolbar);
      click(pushFlyoutButton);

      expect(getSelection()).toEqual(['panel1']);
    });

    it('clears the selection on Escape', () => {
      renderGestures();

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(getSelection()).toEqual([]);
    });

    it('leaves Escape to a focused input', () => {
      renderGestures();

      fireEvent.keyDown(input, { key: 'Escape' });

      expect(getSelection()).toEqual(['panel1']);
    });

    it('handles Escape and Ctrl+A while the panel checkbox is focused', () => {
      const checkbox = createElement(
        createElement(panels.panel1, 'div', { class: 'embPanel__selectPanel' }),
        'input',
        { type: 'checkbox' }
      );
      renderGestures();

      fireEvent.keyDown(checkbox, { key: 'a', ctrlKey: true });
      expect(getSelection()).toEqual(['panel1', 'panel2', 'panel3']);

      fireEvent.keyDown(checkbox, { key: 'Escape' });
      expect(getSelection()).toEqual([]);
    });

    it('moves focus off a previously focused input on a selection gesture, so Escape clears', () => {
      renderGestures();
      input.focus();

      click(panels.panel2, { ctrlKey: true });
      expect(document.activeElement).not.toBe(input);

      fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });
      expect(getSelection()).toEqual([]);
    });

    it('selects every mounted panel on Ctrl+A instead of selecting the page text', () => {
      renderGestures({ unmountedPanelIds: ['collapsedPanel'] });

      const notPrevented = fireEvent.keyDown(document, { key: 'a', ctrlKey: true });

      expect(notPrevented).toBe(false);
      expect(getSelection()).toEqual(['panel1', 'panel2', 'panel3']);
    });

    it('leaves Ctrl+A to a focused input', () => {
      renderGestures();

      const notPrevented = fireEvent.keyDown(input, { key: 'a', ctrlKey: true });

      expect(notPrevented).toBe(true);
      expect(getSelection()).toEqual(['panel1']);
    });

    it('ignores Ctrl+Shift+A and A without the modifier', () => {
      renderGestures();

      fireEvent.keyDown(document, { key: 'A', ctrlKey: true, shiftKey: true });
      fireEvent.keyDown(document, { key: 'a' });

      expect(getSelection()).toEqual(['panel1']);
    });
  });

  describe('rectangle selection', () => {
    it('adds only the panels the rectangle touches', () => {
      const { result } = renderGestures();

      // Spans panel1 and panel2 and misses panel3, so "the panel where the drag started" and "every panel" both fail
      fireEvent.mouseDown(panelContent, { button: 0, ctrlKey: true, clientX: 50, clientY: 50 });
      fireEvent.mouseMove(document, { clientX: 250, clientY: 60 });
      expect(result.current.marqueeRect).toEqual({ left: 50, top: 50, right: 250, bottom: 60 });

      fireEvent.mouseUp(document, { button: 0, ctrlKey: true, clientX: 250, clientY: 60 });

      expect(getSelection()).toEqual(['panel1', 'panel2']);
      expect(result.current.marqueeRect).toBeUndefined();
    });

    it('treats a movement within the threshold as a click', () => {
      const { result } = renderGestures();

      fireEvent.mouseDown(panels.panel2, { button: 0, ctrlKey: true, clientX: 250, clientY: 50 });
      fireEvent.mouseMove(document, { clientX: 252, clientY: 51 });
      // A rectangle would already be set here; mouseup clears it on both paths
      expect(result.current.marqueeRect).toBeUndefined();

      fireEvent.mouseUp(document, { button: 0, ctrlKey: true, clientX: 252, clientY: 51 });

      expect(getSelection()).toEqual(['panel2']);
    });

    it('leaves a Ctrl+Shift drag to the panel content when nothing is selected, e.g. a map box zoom', () => {
      const onPanelContentMouseDown = jest.fn();
      panelContent.addEventListener('mousedown', onPanelContentMouseDown);
      const { result } = renderGestures();
      const init = { button: 0, ctrlKey: true, shiftKey: true };

      const notPrevented = fireEvent.mouseDown(panelContent, { ...init, clientX: 50, clientY: 50 });
      fireEvent.mouseMove(document, { ...init, clientX: 250, clientY: 60 });
      expect(result.current.marqueeRect).toBeUndefined();
      fireEvent.mouseUp(document, { ...init, clientX: 250, clientY: 60 });

      expect(notPrevented).toBe(true);
      expect(onPanelContentMouseDown).toHaveBeenCalledTimes(1);
      expect(getSelection()).toEqual([]);
    });
  });

  describe('select hint', () => {
    it('places the hint on the clicked panel, relative to the grid, and keeps it while scrolling', () => {
      setBoundingRect(root, { left: 10, top: 40, right: 1000, bottom: 1000 });
      setBoundingRect(panels.panel2, { left: 210, top: 140, right: 310, bottom: 240 });
      const header = createElement(panels.panel2, 'div', { class: 'embPanel__header' });
      const { result } = renderGestures();

      click(header);
      fireEvent.scroll(document);

      expect(result.current.selectHintRect).toEqual({
        left: 200,
        top: 100,
        right: 300,
        bottom: 200,
      });
    });
  });
});
