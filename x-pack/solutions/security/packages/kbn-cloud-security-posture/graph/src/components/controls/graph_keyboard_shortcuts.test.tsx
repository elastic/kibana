/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createRef, useRef } from 'react';
import { render, fireEvent } from '@testing-library/react';
import { useReactFlow } from '@xyflow/react';
import {
  GraphKeyboardShortcuts,
  type GraphKeyboardShortcutsProps,
} from './graph_keyboard_shortcuts';

jest.mock('@xyflow/react', () => ({
  useReactFlow: jest.fn(),
}));

const useReactFlowMock = useReactFlow as jest.Mock;

const fitViewOptions = { duration: 200 };

type TestProps = Partial<Omit<GraphKeyboardShortcutsProps, 'graphRootRef'>> & {
  testIdPrefix?: string;
};

const TestHarness = ({ ownPanelRefs = [], testIdPrefix = '', ...props }: TestProps) => {
  const graphRootRef = useRef<HTMLDivElement>(null);
  return (
    <div role="dialog" data-test-subj={`${testIdPrefix}hostDialog`}>
      <div ref={graphRootRef} tabIndex={-1} data-test-subj={`${testIdPrefix}graphRoot`}>
        <input type="text" data-test-subj={`${testIdPrefix}textInput`} />
        <input type="checkbox" data-test-subj={`${testIdPrefix}checkbox`} />
        <GraphKeyboardShortcuts
          enabled={true}
          graphRootRef={graphRootRef}
          ownPanelRefs={ownPanelRefs}
          fitViewOptions={fitViewOptions}
          onToggleDisplayOptions={jest.fn()}
          {...props}
        />
      </div>
    </div>
  );
};

const renderHarness = (props: TestProps = {}) => {
  const result = render(<TestHarness {...props} />);
  const pressKey = (init: KeyboardEventInit) =>
    fireEvent.keyDown(result.getByTestId('graphRoot'), init);
  return { ...result, pressKey };
};

describe('GraphKeyboardShortcuts', () => {
  let zoomIn: jest.Mock;
  let zoomOut: jest.Mock;
  let fitView: jest.Mock;

  beforeEach(() => {
    zoomIn = jest.fn();
    zoomOut = jest.fn();
    fitView = jest.fn();
    useReactFlowMock.mockReturnValue({ zoomIn, zoomOut, fitView });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should toggle search on "s"', () => {
    const onToggleSearch = jest.fn();
    const { pressKey } = renderHarness({ onToggleSearch });

    pressKey({ key: 's' });

    expect(onToggleSearch).toHaveBeenCalledTimes(1);
  });

  it('should toggle layers on "d"', () => {
    const onToggleDisplayOptions = jest.fn();
    const { pressKey } = renderHarness({ onToggleDisplayOptions });

    pressKey({ key: 'd' });

    expect(onToggleDisplayOptions).toHaveBeenCalledTimes(1);
  });

  it.each(['+', '='])('should zoom in on "%s"', (key) => {
    const { pressKey } = renderHarness();

    pressKey({ key });

    expect(zoomIn).toHaveBeenCalledWith({ duration: 200 });
  });

  it.each(['-', '_'])('should zoom out on "%s"', (key) => {
    const { pressKey } = renderHarness();

    pressKey({ key });

    expect(zoomOut).toHaveBeenCalledWith({ duration: 200 });
  });

  it('should fit the view on "0"', () => {
    const { pressKey } = renderHarness();

    pressKey({ key: '0' });

    expect(fitView).toHaveBeenCalledWith(fitViewOptions);
  });

  it('should focus on the origin nodes on "c"', () => {
    const { pressKey } = renderHarness({ nodeIdsToCenterOn: ['node1'] });

    pressKey({ key: 'c' });

    expect(fitView).toHaveBeenCalledWith({ ...fitViewOptions, nodes: [{ id: 'node1' }] });
  });

  it('should not focus on origin on "c" when there are no origin nodes', () => {
    const { pressKey } = renderHarness({ nodeIdsToCenterOn: [] });

    pressKey({ key: 'c' });

    expect(fitView).not.toHaveBeenCalled();
  });

  it('should match letter shortcuts regardless of case', () => {
    const onToggleDisplayOptions = jest.fn();
    const { pressKey } = renderHarness({ onToggleDisplayOptions });

    pressKey({ key: 'D', shiftKey: true });

    expect(onToggleDisplayOptions).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['ctrlKey', { ctrlKey: true }],
    ['metaKey', { metaKey: true }],
    ['altKey', { altKey: true }],
  ])('should ignore shortcuts combined with %s', (_, modifier) => {
    const { pressKey } = renderHarness();

    pressKey({ key: '+', ...modifier });

    expect(zoomIn).not.toHaveBeenCalled();
  });

  it('should ignore keys typed into a text input', () => {
    const { getByTestId } = renderHarness();

    fireEvent.keyDown(getByTestId('textInput'), { key: '0' });

    expect(fitView).not.toHaveBeenCalled();
  });

  it('should handle keys pressed while a checkbox is focused', () => {
    const { getByTestId } = renderHarness();

    fireEvent.keyDown(getByTestId('checkbox'), { key: '0' });

    expect(fitView).toHaveBeenCalledTimes(1);
  });

  it('should ignore shortcuts when disabled', () => {
    const { pressKey } = renderHarness({ enabled: false });

    pressKey({ key: '+' });

    expect(zoomIn).not.toHaveBeenCalled();
  });

  it('should keep zooming while the key is held but not repeat toggles', () => {
    const onToggleDisplayOptions = jest.fn();
    const { pressKey } = renderHarness({ onToggleDisplayOptions });

    pressKey({ key: '+', repeat: true });
    pressKey({ key: 'd', repeat: true });

    expect(zoomIn).toHaveBeenCalledTimes(1);
    expect(onToggleDisplayOptions).not.toHaveBeenCalled();
  });

  it('should ignore keys pressed while focus is outside the graph', () => {
    const { getByTestId } = renderHarness();

    fireEvent.keyDown(document.body, { key: '0' });
    fireEvent.keyDown(getByTestId('hostDialog'), { key: '0' });

    expect(fitView).not.toHaveBeenCalled();
  });

  it('should ignore keys pressed inside an unrelated dialog', () => {
    const { getByTestId } = render(
      <>
        <TestHarness />
        <div role="dialog">
          <button type="button" data-test-subj="otherDialogButton" />
        </div>
      </>
    );

    fireEvent.keyDown(getByTestId('otherDialogButton'), { key: '0' });

    expect(fitView).not.toHaveBeenCalled();
  });

  it("should handle keys pressed inside the graph's own popover panels", () => {
    const panelRef = createRef<HTMLDivElement>();
    const { getByTestId } = render(
      <>
        <TestHarness ownPanelRefs={[panelRef]} />
        <div role="dialog" ref={panelRef}>
          <button type="button" data-test-subj="ownPanelButton" />
        </div>
      </>
    );

    fireEvent.keyDown(getByTestId('ownPanelButton'), { key: '0' });

    expect(fitView).toHaveBeenCalledTimes(1);
  });

  it('should only drive the graph that contains the focus when several graphs are mounted', () => {
    const firstGraphToggle = jest.fn();
    const secondGraphToggle = jest.fn();
    const { getByTestId } = render(
      <>
        <TestHarness testIdPrefix="first-" onToggleDisplayOptions={firstGraphToggle} />
        <TestHarness testIdPrefix="second-" onToggleDisplayOptions={secondGraphToggle} />
      </>
    );

    fireEvent.keyDown(getByTestId('second-graphRoot'), { key: 'd' });

    expect(firstGraphToggle).not.toHaveBeenCalled();
    expect(secondGraphToggle).toHaveBeenCalledTimes(1);
  });

  it('should stop listening after unmount', () => {
    const addEventListenerSpy = jest.spyOn(document, 'addEventListener');
    const removeEventListenerSpy = jest.spyOn(document, 'removeEventListener');
    const { unmount } = render(<TestHarness />);
    const keydownListener = addEventListenerSpy.mock.calls.find(
      ([type]) => type === 'keydown'
    )?.[1];

    unmount();

    expect(keydownListener).toBeDefined();
    expect(removeEventListenerSpy).toHaveBeenCalledWith('keydown', keydownListener);
    addEventListenerSpy.mockRestore();
    removeEventListenerSpy.mockRestore();
  });
});
