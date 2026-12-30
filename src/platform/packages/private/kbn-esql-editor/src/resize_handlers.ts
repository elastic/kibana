/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EDITOR_MAX_HEIGHT,
  EDITOR_MIN_HEIGHT,
  RESIZABLE_CONTAINER_INITIAL_HEIGHT,
} from './esql_editor.styles';

const KEYCODE_ARROW_UP = 38;
const KEYCODE_ARROW_DOWN = 40;

export const onMouseDownResizeHandler = (
  mouseDownEvent: React.MouseEvent<HTMLButtonElement, MouseEvent> | React.TouchEvent,
  height: number,
  setHeight: (height: number) => void,
  secondPanelHeight?: number,
  setSecondPanelHeight?: (height: number) => void
) => {
  function isMouseEvent(e: React.TouchEvent | React.MouseEvent): e is React.MouseEvent {
    return e && 'pageY' in e;
  }

  const startSize = height;
  const startPosition = isMouseEvent(mouseDownEvent)
    ? mouseDownEvent?.pageY
    : mouseDownEvent?.touches[0].pageY;

  function onMouseMove(mouseMoveEvent: MouseEvent) {
    const h = startSize - startPosition + mouseMoveEvent.pageY;
    const firstPanelHeightValidated = Math.min(Math.max(h, EDITOR_MIN_HEIGHT), EDITOR_MAX_HEIGHT);
    setHeight(firstPanelHeightValidated);
    if (setSecondPanelHeight && secondPanelHeight) {
      const maxHeight = height + secondPanelHeight;
      const secondPanelHeightValidated = Math.min(
        Math.max(maxHeight - firstPanelHeightValidated, RESIZABLE_CONTAINER_INITIAL_HEIGHT),
        maxHeight
      );
      setSecondPanelHeight?.(secondPanelHeightValidated);
    }
  }
  function onMouseUp() {
    document.body.removeEventListener('mousemove', onMouseMove);
  }

  document.body.addEventListener('mousemove', onMouseMove);
  document.body.addEventListener('mouseup', onMouseUp, { once: true });
  document.body.addEventListener('touchend', onMouseUp, { once: true });
};

export const onKeyDownResizeHandler = (
  keyDownEvent: React.KeyboardEvent,
  height: number,
  setHeight: (height: number) => void,
  secondPanelHeight?: number,
  setSecondPanelHeight?: (height: number) => void
) => {
  let h = height;
  if (keyDownEvent.keyCode === KEYCODE_ARROW_UP || keyDownEvent.keyCode === KEYCODE_ARROW_DOWN) {
    const step = keyDownEvent.keyCode === KEYCODE_ARROW_UP ? -10 : 10;
    h = h + step;
    const firstPanelHeightValidated = Math.min(Math.max(h, EDITOR_MIN_HEIGHT), EDITOR_MAX_HEIGHT);
    setHeight(firstPanelHeightValidated);
    if (setSecondPanelHeight && secondPanelHeight) {
      const maxHeight = height + secondPanelHeight;
      const secondPanelHeightValidated = Math.min(
        Math.max(maxHeight - firstPanelHeightValidated, RESIZABLE_CONTAINER_INITIAL_HEIGHT),
        maxHeight
      );
      setSecondPanelHeight?.(secondPanelHeightValidated);
    }
  }
};
