/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { FILE_DROP_SCOPE_ATTRIBUTE, useFileDrop } from './use_file_drop';

const dragEvent = (type: string, { types = ['Files'], files = [] as File[] } = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types, files } });
  return event;
};

describe('useFileDrop', () => {
  let scope: HTMLElement;
  let child: HTMLElement;
  let anchor: HTMLElement;
  const onDropFiles = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    scope = document.createElement('div');
    scope.setAttribute(FILE_DROP_SCOPE_ATTRIBUTE, 'true');
    child = document.createElement('div');
    anchor = document.createElement('span');
    child.appendChild(anchor);
    scope.appendChild(child);
    document.body.appendChild(scope);
  });

  afterEach(() => {
    document.body.removeChild(scope);
  });

  const renderDrop = (disabled = false) => {
    const view = renderHook(() => useFileDrop({ onDropFiles, disabled }));
    act(() => view.result.current.anchorRef(anchor));
    return view;
  };

  it('shows the drop area while files are dragged over the scope', () => {
    const { result } = renderDrop();

    act(() => {
      scope.dispatchEvent(dragEvent('dragenter'));
    });
    expect(result.current.dropArea).toBeDefined();

    act(() => {
      scope.dispatchEvent(dragEvent('dragleave'));
    });
    expect(result.current.dropArea).toBeUndefined();
  });

  it('keeps the drop area when the drag moves over a child of the scope', () => {
    const { result } = renderDrop();

    act(() => {
      scope.dispatchEvent(dragEvent('dragenter'));
      child.dispatchEvent(dragEvent('dragenter'));
      scope.dispatchEvent(dragEvent('dragleave'));
    });

    expect(result.current.dropArea).toBeDefined();
  });

  it('ignores drags that carry no files', () => {
    const { result } = renderDrop();

    act(() => {
      scope.dispatchEvent(dragEvent('dragenter', { types: ['text/plain'] }));
    });

    expect(result.current.dropArea).toBeUndefined();
  });

  it('takes over the dragover so the browser does not open the file', () => {
    renderDrop();
    const event = dragEvent('dragover');

    scope.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it('passes the dropped files on and hides the drop area', () => {
    const { result } = renderDrop();
    const files = [new File([''], 'a.png'), new File([''], 'b.png')];

    act(() => {
      scope.dispatchEvent(dragEvent('dragenter'));
      scope.dispatchEvent(dragEvent('drop', { files }));
    });

    expect(onDropFiles).toHaveBeenCalledWith(files);
    expect(result.current.dropArea).toBeUndefined();
  });

  it('does nothing while disabled', () => {
    const { result } = renderDrop(true);

    act(() => {
      scope.dispatchEvent(dragEvent('dragenter'));
      scope.dispatchEvent(dragEvent('drop', { files: [new File([''], 'a.png')] }));
    });

    expect(result.current.dropArea).toBeUndefined();
    expect(onDropFiles).not.toHaveBeenCalled();
  });

  it('still keeps the browser from opening a file dropped while disabled', () => {
    renderDrop(true);
    const drop = dragEvent('drop', { files: [new File([''], 'a.png')] });
    const dragOver = dragEvent('dragover');

    act(() => {
      scope.dispatchEvent(dragOver);
      scope.dispatchEvent(drop);
    });

    expect(dragOver.defaultPrevented).toBe(true);
    expect(drop.defaultPrevented).toBe(true);
  });

  it('falls back to the parent of the anchor without a marked scope', () => {
    scope.removeAttribute(FILE_DROP_SCOPE_ATTRIBUTE);
    const { result } = renderDrop();

    act(() => {
      child.dispatchEvent(dragEvent('dragenter'));
    });

    expect(result.current.dropArea).toBeDefined();
  });
});
