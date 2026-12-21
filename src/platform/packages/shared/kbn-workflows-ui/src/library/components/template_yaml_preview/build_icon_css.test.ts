/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildIconCss, isPlainSvgGlyph } from './workflow_yaml_preview';

const svgUrl = (svg: string) => `data:image/svg+xml;base64,${btoa(svg)}`;

// Jest mocks `.svg` imports, so these mirror the shapes of the real glyphs.
const glyphs: Record<string, string> = {
  // user.svg / globe.svg: no fill at all
  noFill:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M8 1a7 7 0 1 0 0 14z"/></svg>',
  // output.svg: fill="currentColor"
  currentColor:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1z"/></svg>',
};

describe('buildIconCss', () => {
  it.each(Object.keys(glyphs))('masks a %s glyph with currentColor', (type) => {
    const url = svgUrl(glyphs[type]);
    expect(isPlainSvgGlyph(url)).toBe(true);

    const css = buildIconCss([{ cssClass: `t-${type}`, url }]);
    expect(css).toContain('background-color: currentColor');
    expect(css).toContain('mask-image');
    expect(css).not.toContain('background-image');
  });

  it('keeps colored brand logos as background images', () => {
    const url = svgUrl('<svg viewBox="0 0 16 16"><path fill="#E01E5A" d="M0 0h1z"/></svg>');
    const css = buildIconCss([{ cssClass: 't-slack', url }]);
    expect(css).toContain('background-image');
    expect(css).not.toContain('mask-image');
  });
});
