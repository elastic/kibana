/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Ctx } from './explore_draw';

/** A context that only counts what is drawn. */
export const fakeContext = () => {
  const calls: Record<string, number> = {};
  const texts: string[] = [];
  const count =
    (name: string) =>
    (...args: unknown[]) => {
      calls[name] = (calls[name] ?? 0) + 1;
      if (name === 'fillText') {
        texts.push(String(args[0]));
      }
    };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'middle',
    createRadialGradient: () => ({ addColorStop: () => {} }),
    ...Object.fromEntries(
      [
        'save',
        'restore',
        'setTransform',
        'clearRect',
        'beginPath',
        'closePath',
        'moveTo',
        'lineTo',
        'arc',
        'quadraticCurveTo',
        'fill',
        'stroke',
        'fillRect',
        'fillText',
        'drawImage',
      ].map((name) => [name, count(name)])
    ),
  } as unknown as Ctx;
  return { ctx, calls, texts };
};
