/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'node:crypto';
import React, { type ReactNode } from 'react';
import { Chart } from '@elastic/charts';
import { renderChart } from '@elastic/charts/headless';
import {
  EMPTY_LINE_HEIGHT,
  EMPTY_TEXT_SIZE,
  emptyTextOf,
  sceneSpecs,
} from '@elastic/isomer-charts-elastic/engine';
import type { Scene, SceneKind, SceneRenderer } from '@elastic/isomer-primitives-charts/scene';

/** `renderChart` throws for word clouds, which draw on a canvas of their own. */
const DRAWN_KINDS: ReadonlySet<SceneKind> = new Set([
  'metric',
  'xy',
  'partition',
  'heatmap',
  'gauge',
]);

/** A digest of a Scene, which keys its drawing, and names a chart whose node has no id the same on every render. */
const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** The note a Scene with nothing to draw shows, centered in its box, as the browser engine draws it. */
const EmptyChart = ({ scene, text }: { scene: Scene; text: string }) => {
  const { size, chrome, title } = scene;
  return (
    <div
      role="img"
      aria-label={title ?? text}
      style={{
        width: size?.width,
        height: size?.height,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        color: chrome.textSubdued,
        background: chrome.background,
        fontSize: EMPTY_TEXT_SIZE,
        lineHeight: `${EMPTY_LINE_HEIGHT}px`,
      }}
    >
      <span>{text}</span>
    </div>
  );
};

/** The markup of the charts drawn last, least recently used first, within a character budget. */
const createDrawingCache = (maxChars: number) => {
  const drawings = new Map<string, string>();
  let chars = 0;
  return (key: string, draw: () => string): string => {
    const cached = drawings.get(key);
    if (cached !== undefined) {
      drawings.delete(key);
      drawings.set(key, cached);
      return cached;
    }
    const html = draw();
    if (html.length <= maxChars) {
      drawings.set(key, html);
      chars += html.length;
      for (const [oldest, { length }] of drawings) {
        if (chars <= maxChars) {
          break;
        }
        drawings.delete(oldest);
        chars -= length;
      }
    }
    return html;
  };
};

export interface ElasticChartsNodeRendererOptions {
  /**
   * How much chart markup to keep, in characters, so a Scene drawn again at the same size is not rendered again.
   * Defaults to 8 million; `0` keeps none.
   */
  cacheChars?: number;
}

/**
 * A `SceneRenderer` that draws Scenes on Kibana's server with Elastic Charts' headless `renderChart`, as static
 * markup at the Scene's size. The page needs {@link elasticChartsNodeStylesheet} for the Scene's scheme.
 */
export const createElasticChartsNodeRenderer = ({
  cacheChars = 8_000_000,
}: ElasticChartsNodeRendererOptions = {}): SceneRenderer<ReactNode> => {
  const cached = createDrawingCache(cacheChars);
  return {
    id: 'elastic-charts-node',
    environments: ['node'],
    sized: true,
    supports: (kind) => DRAWN_KINDS.has(kind),
    render: (scene, { onEvent: _onEvent, ...env }) => {
      const empty = emptyTextOf(scene);
      if (empty !== undefined) {
        return <EmptyChart scene={scene} text={empty} />;
      }
      const { size, kind } = scene;
      if (size === undefined) {
        throw new Error(`elastic-charts-node draws a ${kind} Scene only at a size`);
      }
      // The Scene carries its size and scheme; the node id names the chart in its markup.
      const digest = hash(JSON.stringify([scene, env.nodeId, env.fillWidth]));
      const html = cached(digest, () =>
        renderChart(
          <Chart id={`ech-${env.nodeId ?? digest}`} size={size}>
            {sceneSpecs(scene, env)}
          </Chart>
        )
      );
      return <div dangerouslySetInnerHTML={{ __html: html }} />;
    },
  };
};
