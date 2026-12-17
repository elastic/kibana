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
import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';
import { componentsPack, componentsPrimitives } from '../../pack';
import type { ContextNode } from '.';

const { surfaces, validate } = createIsomerRuntime({ packs: [componentsPack] });
const { Composition, Context, toComposition } = buildJsxShim(componentsPrimitives);

const line = (...texts: string[]): ContextNode => ({
  type: 'context',
  items: texts.map((text) => ({ text })),
});
const slackText = (node: ContextNode): string => {
  const [block] = surfaces.slack.renderNode(node).blocks;
  if (block?.type !== 'context') {
    throw new Error(`expected a context block, got ${block?.type}`);
  }
  const [element] = block.elements;
  return element.type === 'mrkdwn' ? element.text : '';
};

describe('context', () => {
  it('takes 1 to 10 items, none blank', () => {
    expect(validate({ type: 'view', body: [line()] }).valid).toBe(false);
    expect(validate({ type: 'view', body: [line('Owner: SRE', ' ')] }).valid).toBe(false);
    expect(validate({ type: 'view', body: [line(...Array(10).fill('a'))] }).valid).toBe(true);
    expect(validate({ type: 'view', body: [line(...Array(11).fill('a'))] }).valid).toBe(false);
  });

  it('joins items into one escaped, verbatim Slack mrkdwn element', () => {
    expect(
      surfaces.slack.renderNode(line('⏳ Investigating…', 'Automation: <a & b> @here')).blocks
    ).toEqual([
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: '⏳ Investigating…  ·  Automation: &lt;a &amp; b&gt; @here',
            verbatim: true,
          },
        ],
      },
    ]);
  });

  it('clamps the Slack element to its limit without cutting an entity', () => {
    const text = slackText(line(...Array(10).fill(`${'&'.repeat(60)} ${'x'.repeat(400)}`)));

    expect(text.length).toBeLessThanOrEqual(SLACK_LIMITS.contextElementChars);
    expect(text.endsWith('…')).toBe(true);
    expect(text.replace(/&amp;/g, '')).not.toContain('&');
  });

  it('keeps the Slack element non-empty when escaping inflates every character', () => {
    const text = slackText(line(...Array(10).fill('&'.repeat(500))));

    expect(text.length).toBeLessThanOrEqual(SLACK_LIMITS.contextElementChars);
    expect(text.length).toBeGreaterThan(SLACK_LIMITS.contextElementChars - 10);
    expect(text.startsWith('&amp;')).toBe(true);
  });

  it('renders one line on the other surfaces', () => {
    const node = line('Owner: SRE', 'Updated\n5 minutes ago');

    expect(renderToStaticMarkup(surfaces.react.renderNode(node))).toBe(
      '<p class="componentsContext-root">Owner: SRE · Updated 5 minutes ago</p>'
    );
    expect(surfaces.text.renderNode(node)).toBe('Owner: SRE · Updated 5 minutes ago');
    expect(surfaces.markdown.renderNode(node)).toBe('Owner: SRE · Updated 5 minutes ago');
  });

  describe('with badges and times', () => {
    const node: ContextNode = {
      type: 'context',
      items: [
        { text: 'Updated', time: '2026-11-03T14:00:00Z' },
        { text: 'Owner: SRE' },
        { text: 'Critical', badge: 'danger' },
        { text: 'a & b', badge: 'hollow' },
      ],
    };

    beforeEach(() => jest.useFakeTimers({ now: Date.parse('2026-11-03T17:00:00Z') }));
    afterEach(() => jest.useRealTimers());

    it('draws badges, and the time relative to the render', () => {
      expect(renderToStaticMarkup(surfaces.react.renderNode(node))).toBe(
        '<p class="componentsContext-root">Updated 3h ago · Owner: SRE <span class="componentsBadge-badge componentsBadge-danger">Critical</span> <span class="componentsBadge-badge componentsBadge-hollow">a &amp; b</span></p>'
      );
    });

    it('writes the time absolutely in text and Markdown', () => {
      expect(surfaces.text.renderNode(node)).toBe(
        'Updated Nov 3, 2026, 2:00 PM UTC · Owner: SRE · Critical · a & b'
      );
    });

    it('lets Slack write the time for each reader, marks badges with a circle of their color, and escapes the rest', () => {
      expect(slackText(node)).toBe(
        'Updated <!date^1793714400^{ago}|Nov 3, 2026, 2:00 PM UTC>  ·  Owner: SRE  ·  🔴 Critical  ·  a &amp; b'
      );
    });

    it('falls back to absolute times when the dates would not fit', () => {
      const long = line(...Array(10).fill('x'.repeat(400)));
      const text = slackText({
        ...long,
        items: [{ text: 'Updated', time: '2026-11-03T14:00:00Z' }, ...long.items.slice(1)],
      });

      expect(text).toMatch(/^Updated Nov 3, 2026, 2:00 PM UTC/);
      expect(text).not.toContain('<!date');
      expect(text.length).toBeLessThanOrEqual(SLACK_LIMITS.contextElementChars);
    });

    it('rejects a time without its offset', () => {
      const offsetless = { type: 'context', items: [{ text: 'At', time: '2026-11-03T14:00:00' }] };

      expect(validate({ type: 'view', body: [offsetless] }).valid).toBe(false);
    });

    it('is authored from Context.Item props', () => {
      expect(
        toComposition(
          <Composition>
            <Context>
              <Context.Item time="2026-11-03T14:00:00Z">Updated</Context.Item>
              <Context.Item badge="danger">Critical</Context.Item>
            </Context>
          </Composition>
        ).body
      ).toEqual([
        {
          type: 'context',
          items: [
            { text: 'Updated', time: '2026-11-03T14:00:00Z' },
            { text: 'Critical', badge: 'danger' },
          ],
        },
      ]);
    });
  });

  describe('with an icon', () => {
    const node: ContextNode = {
      type: 'context',
      items: [{ text: 'Updated' }, { text: 'Trigger · Alert', icon: 'warning' }],
    };

    it('draws the icon before its text', () => {
      const html = renderToStaticMarkup(surfaces.react.renderNode(node));

      expect(html).toMatch(
        /^<p class="componentsContext-root">Updated · <svg [^>]*class="componentsContext-icon"[^>]*>.*<\/svg>Trigger · Alert<\/p>$/
      );
      expect(html).toContain('aria-hidden="true"');
    });

    it('puts the closest emoji before the text in Slack, and leaves the icon out of text', () => {
      expect(slackText(node)).toBe('Updated  ·  ⚠️ Trigger · Alert');
      expect(surfaces.text.renderNode(node)).toBe('Updated · Trigger · Alert');
    });

    it('takes only a known icon', () => {
      const unknown = { type: 'context', items: [{ text: 'Trigger', icon: 'bell' }] };

      expect(validate({ type: 'view', body: [node] }).valid).toBe(true);
      expect(validate({ type: 'view', body: [unknown] }).valid).toBe(false);
    });
  });

  it('is authored from Context.Item children', () => {
    expect(
      toComposition(
        <Composition>
          <Context>
            <Context.Item>Owner: SRE</Context.Item>
            <Context.Item>Updated 5 minutes ago</Context.Item>
          </Context>
        </Composition>
      ).body
    ).toEqual([line('Owner: SRE', 'Updated 5 minutes ago')]);
  });
});
