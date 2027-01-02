/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import { buildJsxShim } from '@elastic/isomer-sdk/author';
import { componentsPack, componentsPrimitives } from '../../pack';
import type { TagsNode } from '.';

const { surfaces, validate } = createIsomerRuntime({ packs: [componentsPack] });
const { Composition, Tags, toComposition } = buildJsxShim(componentsPrimitives);

const tagsOf = (items: TagsNode['items'], list?: boolean): TagsNode => ({
  type: 'tags',
  ...(list && { list }),
  items,
});

const actions = tagsOf([
  {
    title: 'Roll back',
    tags: [
      { text: 'High confidence', badge: 'success' },
      { text: 'Low impact', badge: 'neutral' },
    ],
  },
  { title: 'Scale out', tags: [{ text: 'Medium confidence', badge: 'warning' }] },
]);

describe('tags', () => {
  it('takes 1 to 20 items of up to 5 tags', () => {
    const valid = (node: TagsNode) => validate({ type: 'view', body: [node] }).valid;
    const tag = { text: 'Open' };

    expect(valid(tagsOf([]))).toBe(false);
    expect(valid(tagsOf(Array(20).fill({ tags: [tag] })))).toBe(true);
    expect(valid(tagsOf(Array(21).fill({ tags: [tag] })))).toBe(false);
    expect(valid(tagsOf([{ tags: Array(6).fill(tag) }]))).toBe(false);
    expect(valid(tagsOf([{ tags: [{ text: ' ' }] }]))).toBe(false);
  });

  it('rejects an item with nothing to draw, which Slack would refuse to post', () => {
    const errorPaths = (item: TagsNode['items'][number]) =>
      validate({ type: 'view', body: [tagsOf([item])] }).errors.map(({ path }) => path);

    expect(errorPaths({})).toEqual(['body[0].items[0]']);
    expect(errorPaths({ tags: [] })).toEqual(['body[0].items[0]']);
    expect(errorPaths({ title: 'Roll back' })).toEqual([]);
    expect(errorPaths({ tags: [], text: 'Unaffected.' })).toEqual([]);
  });

  it('draws Slack tags in their colors, each titled item set apart by a blank line', () => {
    expect(surfaces.slack.renderNode(actions).blocks).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [
              { type: 'text', text: 'Roll back\n', style: { bold: true } },
              { type: 'tag', text: 'High confidence', color: 'green' },
              { type: 'text', text: ' ' },
              { type: 'tag', text: 'Low impact', color: 'gray' },
              { type: 'text', text: '\n' },
            ],
          },
          {
            type: 'rich_text_section',
            elements: [
              { type: 'text', text: 'Scale out\n', style: { bold: true } },
              { type: 'tag', text: 'Medium confidence', color: 'yellow' },
            ],
          },
        ],
      },
    ]);
  });

  it('draws a bulleted list of uncolored tags followed by text', () => {
    const node = tagsOf([{ tags: [{ text: 'checkout' }], text: 'p99 doubled.' }], true);

    expect(surfaces.slack.renderNode(node).blocks).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_list',
            style: 'bullet',
            elements: [
              {
                type: 'rich_text_section',
                elements: [
                  { type: 'tag', text: 'checkout' },
                  { type: 'text', text: '  p99 doubled.' },
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(surfaces.markdown.renderNode(node)).toBe('- `checkout` p99 doubled.');
    expect(surfaces.text.renderNode(node)).toBe('- checkout — p99 doubled.');
  });

  it('shows each tag as text in Markdown and plain text', () => {
    expect(surfaces.markdown.renderNode(actions)).toBe(
      '**Roll back**\\\n`High confidence` `Low impact`\n\n**Scale out**\\\n`Medium confidence`'
    );
    expect(surfaces.text.renderNode(actions)).toBe(
      'Roll back — High confidence · Low impact\nScale out — Medium confidence'
    );
  });

  it('takes each item text from its JSX children', () => {
    expect(
      toComposition(
        <Composition>
          <Tags list>
            <Tags.Item tags={[{ text: 'checkout' }]}>p99 doubled.</Tags.Item>
          </Tags>
        </Composition>
      ).body
    ).toEqual([tagsOf([{ tags: [{ text: 'checkout' }], text: 'p99 doubled.' }], true)]);
  });
});
