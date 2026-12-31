/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { calculatePopoverPosition } from '@elastic/eui';
import type { Item, SceneItem, View } from 'vega';
import { formatValue as createTooltipContent } from 'vega-tooltip';
import _ from 'lodash';
import type { ParsedTooltipConfig } from '../data_model/types';

// Some of this code was adapted from https://github.com/vega/vega-tooltip

const tooltipId = 'vega-kibana-tooltip';

/** The scenegraph handler Vega passes as the first argument of a tooltip handler. */
interface SceneHandler {
  origin(): [number, number];
}

/** vega's `Item` type omits the scenegraph bounds that the tooltip is anchored to. */
type BoundedItem = Item & Pick<SceneItem, 'bounds'>;

/** A group enclosing a mark; vega's typings leave `mark.group` untyped. */
interface GroupItem {
  x: number;
  y: number;
  mark: { group?: GroupItem };
}

/**
 * Simulate the result of the DOM's getBoundingClientRect()
 */
function createRect(left: number, top: number, width: number, height: number) {
  return {
    left,
    top,
    width,
    height,
    x: left,
    y: top,
    right: left + width,
    bottom: top + height,
  };
}

/**
 * The tooltip handler class.
 */
export class TooltipHandler {
  private readonly position: ParsedTooltipConfig['position'];
  private readonly padding: number;
  private readonly centerOnMark: number;
  private readonly textTruncate: boolean;

  constructor(
    private readonly container: HTMLElement,
    view: View,
    opts: ParsedTooltipConfig
  ) {
    this.position = opts.position;
    this.padding = opts.padding;
    this.centerOnMark = opts.centerOnMark;
    this.textTruncate = opts.textTruncate;

    view.tooltip(this.handler.bind(this));
  }

  /**
   * The handler function.
   */
  handler(sceneHandler: SceneHandler, event: MouseEvent, item: Item, value: unknown): void {
    this.hideTooltip();

    // hide tooltip for null, undefined, or empty string values
    if (value == null || value === '') {
      return;
    }

    const el = document.createElement('div');
    el.setAttribute('id', tooltipId);
    el.classList.add('vgaVis__tooltip', `vgaVis__tooltip--${this.position}`);

    if (this.textTruncate) {
      el.classList.add('vgaVis__tooltip--textTruncate');
    }

    // Sanitized HTML is created by the tooltip library,
    // with a large number of tests, hence suppressing eslint here.
    // eslint-disable-next-line no-unsanitized/property
    el.innerHTML = createTooltipContent(value, _.escape, 2);

    // add to DOM to calculate tooltip size
    document.body.appendChild(el);

    const { bounds } = item as BoundedItem;

    // if centerOnMark numeric value is smaller than the size of the mark, use mouse [x,y]
    let anchorBounds;
    if (bounds.width() > this.centerOnMark || bounds.height() > this.centerOnMark) {
      // I would expect clientX/Y, but that shows incorrectly
      anchorBounds = createRect(event.clientX, event.clientY, 0, 0);
    } else {
      const containerBox = this.container.getBoundingClientRect();
      const [originX, originY] = sceneHandler.origin();
      let left = containerBox.left + originX + bounds.x1;
      let top = containerBox.top + originY + bounds.y1;

      // loop item mark group
      let group: GroupItem | undefined = item.mark.group;
      while (group) {
        left += group.x;
        top += group.y;
        group = group.mark.group;
      }

      anchorBounds = createRect(left, top, bounds.width(), bounds.height());
    }

    const pos = calculatePopoverPosition(
      anchorBounds,
      el.getBoundingClientRect(),
      this.position,
      this.padding
    );

    el.setAttribute('style', `top: ${pos.top}px; left: ${pos.left}px`);
  }

  hideTooltip(): void {
    const el = document.getElementById(tooltipId);
    if (el) el.remove();
  }
}
