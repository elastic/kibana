/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import { layoutWidthOf, withLayoutWidth } from '@elastic/isomer-sdk';
import { componentsPack } from '../../pack';
import type { ComponentsRenderContext } from '../../lib';
import type { MarkdownNode } from '../markdown';
import type { PanelNode } from '.';
import { panelReactRenderer } from './panel_react';

const { surfaces, validate } = createIsomerRuntime({ packs: [componentsPack] });

const prose: MarkdownNode = { type: 'markdown', text: 'Latency doubled.' };
const panel = (fields: Omit<PanelNode, 'type'>): PanelNode => ({ type: 'panel', ...fields });
const view = (node: PanelNode) => ({ type: 'view' as const, body: [node] });

/** Draws the panel straight through its React renderer, recording the layout width its body is given. */
const drawPanel = (context: ComponentsRenderContext) => {
  let bodyWidth: number | undefined;
  // Only the scope's `renderReact` is reached, so the stub holds nothing else.
  const env = {
    context,
    scope: {
      renderReact: (_child: unknown, childContext: unknown) => {
        bodyWidth = layoutWidthOf(childContext);
        return null;
      },
    },
  } as unknown as Parameters<typeof panelReactRenderer>[1];
  const html = renderToStaticMarkup(<>{panelReactRenderer(panel({ body: [prose] }), env)}</>);
  return { html, bodyWidth };
};

describe('panel', () => {
  it('rejects a blank title and an empty body', () => {
    const { errors } = validate(view(panel({ title: ' ', body: [] })));

    expect(errors.map(({ path }) => path).sort()).toEqual(['body[0].body', 'body[0].title']);
  });

  it('frames its body in HTML, with the title inside the frame', () => {
    const { html, css } = surfaces.html.render(view(panel({ title: 'Latency', body: [prose] })));

    expect(html).toMatch(
      /<div class="componentsPanel-root"><h4 class="componentsPanel-title">Latency<\/h4>.*Latency doubled\..*<\/div>/s
    );
    // The body's layout width assumes 12px padding and a 1px border.
    expect(css).toContain('--isomer-size-m:12px');
    expect(css).toContain('--isomer-border-width-thin:1px');
    expect(css).toMatch(
      /\.componentsPanel-root\{[^}]*padding:var\(--isomer-size-m\);border:var\(--isomer-border-width-thin\) solid/
    );
  });

  it('shrinks to its body off a browser, where charts draw at a fixed size, and fills its room in one', () => {
    expect(drawPanel({ environment: 'node' }).html).toContain(
      'class="componentsPanel-root componentsPanel-fitted"'
    );
    expect(drawPanel({ environment: 'browser' }).html).toContain('class="componentsPanel-root"');
  });

  it('lays its body out in the width it is given, less its padding and border', () => {
    expect(drawPanel(withLayoutWidth({}, 600)).bodyWidth).toBe(574);
    expect(drawPanel(withLayoutWidth({}, 20)).bodyWidth).toBe(0);
    expect(drawPanel({}).bodyWidth).toBeUndefined();
  });

  it('gives Slack the title as a level 3 header over the body', () => {
    expect(surfaces.slack.render(view(panel({ title: 'Latency', body: [prose] }))).blocks).toEqual([
      {
        type: 'header',
        text: { type: 'plain_text', text: 'Latency', emoji: true },
        level: 3,
      },
      {
        type: 'rich_text',
        elements: [
          { type: 'rich_text_section', elements: [{ type: 'text', text: 'Latency doubled.' }] },
        ],
      },
    ]);
  });

  it('renders only the body when it has no title', () => {
    const node = panel({ body: [prose] });

    expect(surfaces.slack.render(view(node)).blocks.map(({ type }) => type)).toEqual(['rich_text']);
    expect(surfaces.markdown.renderNode(node)).toBe('Latency doubled.');
    expect(surfaces.text.renderNode(node)).toBe('Latency doubled.');
  });
});
