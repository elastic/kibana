/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactElement } from 'react';
import type { AnnotationClickDatum } from '../../annotation_click_datum';

/**
 * Draws the hover of some annotations in place of the chart's default annotation tooltip. It gets
 * the annotations as an annotation click reports them, so the hover and a click handler read the
 * same data.
 *
 * @experimental
 */
export interface AnnotationTooltipRenderer {
  /** Namespaced id, for example `alertingV2.alertEpisodes`. */
  readonly id: string;
  /** The hover of these annotations, or `undefined` to leave them to the default tooltip. */
  readonly render: (annotations: AnnotationClickDatum[]) => ReactElement | undefined;
}

export type RenderAnnotationTooltip = AnnotationTooltipRenderer['render'];

/** Registered annotation tooltip renderers; the first that renders an annotation set wins. */
export class AnnotationTooltipRegistry {
  private readonly renderers = new Map<string, AnnotationTooltipRenderer>();

  public readonly register = (renderer: AnnotationTooltipRenderer): void => {
    if (this.renderers.has(renderer.id)) {
      throw new Error(`An annotation tooltip renderer with id [${renderer.id}] is registered`);
    }
    this.renderers.set(renderer.id, renderer);
  };

  public readonly render: RenderAnnotationTooltip = (annotations) => {
    for (const renderer of this.renderers.values()) {
      const element = renderer.render(annotations);
      if (element) {
        return element;
      }
    }
    return undefined;
  };
}
