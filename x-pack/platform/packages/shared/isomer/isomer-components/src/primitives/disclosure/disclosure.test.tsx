/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import { buildJsxShim } from '@elastic/isomer-sdk/author';
import { componentsPack, componentsPrimitives } from '../../pack';
import type { MarkdownNode } from '../markdown';
import type { DisclosureNode } from '.';

const { surfaces, validate } = createIsomerRuntime({ packs: [componentsPack] });
const { Composition, Disclosure, Markdown, toComposition } = buildJsxShim(componentsPrimitives);

const prose: MarkdownNode = { type: 'markdown', text: 'Latency doubled.' };
const disclosure = (fields: Omit<DisclosureNode, 'type'>): DisclosureNode => ({
  type: 'disclosure',
  ...fields,
});
const node = disclosure({ title: 'Details', subtitle: 'Evidence', body: [prose] });

describe('disclosure', () => {
  it('rejects a blank title and an empty body', () => {
    const { errors } = validate({ type: 'view', body: [disclosure({ title: ' ', body: [] })] });

    expect(errors.map(({ path }) => path).sort()).toEqual(['body[0].body', 'body[0].title']);
  });

  it('renders a Slack container that starts collapsed', () => {
    expect(surfaces.slack.render({ type: 'view', body: [node] }).blocks).toEqual([
      expect.objectContaining({
        type: 'container',
        title: { type: 'plain_text', text: 'Details', emoji: true },
        subtitle: { type: 'plain_text', text: 'Evidence' },
        is_collapsible: true,
        default_collapsed: true,
      }),
    ]);
  });

  it('renders a closed details element in React', () => {
    expect(renderToStaticMarkup(surfaces.react.renderNode(node))).toMatch(
      /^<details class="[^"]*"><summary class="[^"]*"><div><h4[^>]*>Details<\/h4><p[^>]*>Evidence<\/p><\/div><\/summary><div class="componentsMarkdown-root">/
    );
  });

  it('shows its content open in Markdown and text', () => {
    expect(surfaces.markdown.renderNode(node)).toBe(
      '#### Details\n\n_Evidence_\n\nLatency doubled.'
    );
    expect(surfaces.text.renderNode(node)).toBe('Details\n\nEvidence\n\nLatency doubled.');
  });

  it('starts open with a count when asked to', () => {
    const open = disclosure({
      title: 'Critical',
      tag: { text: '3', badge: 'danger' },
      open: true,
      flush: true,
      body: [prose],
    });

    expect(renderToStaticMarkup(surfaces.react.renderNode(open))).toMatch(
      /^<details open="" class="[^"]*">.*Critical<span class="[^"]*">3<\/span><\/h4>/
    );
    expect(surfaces.markdown.renderNode(open)).toBe('#### Critical (3)\n\nLatency doubled.');
    expect(surfaces.slack.renderNode(open).blocks).toEqual([
      expect.objectContaining({
        title: { type: 'plain_text', text: '🔴 Critical (3)', emoji: true },
        is_collapsible: true,
        default_collapsed: false,
      }),
    ]);
  });

  it('is authored from its node children', () => {
    expect(
      toComposition(
        <Composition>
          <Disclosure title="Details">
            <Markdown text="Latency doubled." />
          </Disclosure>
        </Composition>
      ).body
    ).toEqual([disclosure({ title: 'Details', body: [prose] })]);
  });
});
