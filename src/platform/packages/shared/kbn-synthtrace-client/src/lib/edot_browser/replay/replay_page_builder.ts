/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  DESKTOP_STAGE_WIDTH,
  MOBILE_MAX_VIEWPORT_WIDTH,
  MOBILE_STAGE_WIDTH,
  type LayoutLength,
  type ReplayElementSpec,
  type ReplayPageSpec,
} from './replay_page_layouts';

interface RrwebNode {
  type: number;
  id: number;
  tagName?: string;
  attributes?: Record<string, string>;
  textContent?: string;
  name?: string;
  publicId?: string;
  systemId?: string;
  childNodes?: RrwebNode[];
}

const PAGE_CSS = [
  'body { margin: 0; font: 16px/1.4 system-ui, sans-serif; color: rgb(26, 28, 33); background: rgb(247, 248, 252); }',
  `.stage { position: relative; width: ${DESKTOP_STAGE_WIDTH}px; margin: 0 auto; background: rgb(255, 255, 255); }`,
  `@media (max-width: ${MOBILE_MAX_VIEWPORT_WIDTH}px) { .stage { width: ${MOBILE_STAGE_WIDTH}px; } }`,
  '.stage * { position: absolute; box-sizing: border-box; margin: 0; }',
  '.site-header { background: rgb(26, 28, 33); color: rgb(255, 255, 255); }',
  '.site-header a { color: rgb(255, 255, 255); text-decoration: none; line-height: 32px; font-weight: 600; }',
  '.hero { background: rgb(228, 236, 252); }',
  'a.cta, a.checkout-button, a.continue-shopping, button { display: flex; align-items: center; justify-content: center; background: rgb(11, 100, 221); color: rgb(255, 255, 255); border: 0; border-radius: 4px; font: inherit; text-decoration: none; cursor: pointer; }',
  'img { background: rgb(211, 218, 230); border-radius: 4px; }',
  'input { padding: 8px; border: 1px solid rgb(152, 162, 179); border-radius: 4px; font: inherit; background: rgb(255, 255, 255); }',
  '.product-card, .cart-summary, .order-summary { border: 1px solid rgb(211, 218, 230); border-radius: 6px; padding: 16px; }',
  'h1 { font-size: 24px; line-height: 32px; }',
  'label { font-weight: 600; }',
].join('\n');

const toPixels = (length: LayoutLength): string =>
  typeof length === 'number' ? `${length}px` : `calc(100% - ${length.fill}px)`;

const styleOf = ({ x, y, width, height }: ReplayElementSpec): string =>
  [
    typeof x === 'number' ? `left: ${x}px` : `right: ${x.right}px`,
    `top: ${y}px`,
    `width: ${toPixels(width)}`,
    `height: ${height}px`,
  ].join('; ');

/**
 * The `data` of an rrweb FullSnapshot event for a page of the layout table, as JSON. The elements
 * are positioned absolutely from the same numbers that `getReplayPageLayout` reports, so the clicks
 * of a session land on them.
 */
export const buildLayoutPageSnapshot = ({
  title,
  stageHeight,
  elements,
}: ReplayPageSpec): string => {
  let nextId = 1;
  const id = () => nextId++;
  const text = (textContent: string): RrwebNode => ({ type: 3, textContent, id: id() });
  const element = (
    tagName: string,
    attributes: Record<string, string>,
    children: () => RrwebNode[] = () => []
  ): RrwebNode => {
    const nodeId = id();
    return { type: 2, tagName, attributes, childNodes: children(), id: nodeId };
  };

  const toNode = (spec: ReplayElementSpec): RrwebNode =>
    element(
      spec.tag,
      {
        ...(spec.id ? { id: spec.id } : {}),
        ...(spec.className ? { class: spec.className } : {}),
        ...(spec.inputType ? { type: spec.inputType } : {}),
        style: styleOf(spec),
      },
      () => [
        ...(spec.text !== undefined ? [text(spec.text)] : []),
        ...(spec.children ?? []).map(toNode),
      ]
    );

  const root: RrwebNode = { type: 0, id: id(), childNodes: [] };
  root.childNodes = [
    { type: 1, name: 'html', publicId: '', systemId: '', id: id() },
    element('html', { lang: 'en' }, () => [
      element('head', {}, () => [
        element('meta', { charset: 'utf-8' }),
        element('title', {}, () => [text(title)]),
        element('style', { _cssText: PAGE_CSS }),
      ]),
      element('body', {}, () => [
        element('div', { class: 'stage', style: `height: ${stageHeight}px` }, () =>
          elements.map(toNode)
        ),
      ]),
    ]),
  ];
  return JSON.stringify({ node: root, initialOffset: { left: 0, top: 0 } });
};
