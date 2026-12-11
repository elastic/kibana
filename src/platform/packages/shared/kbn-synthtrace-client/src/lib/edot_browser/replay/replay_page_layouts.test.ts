/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * @jest-environment jsdom
 */

import type { DOMWindow } from 'jsdom';
import { REPLAY_PAGE_SNAPSHOTS } from './replay_page_snapshots';
import {
  getReplayPageLayout,
  REPLAY_LAYOUT_PAGES,
  type ReplayLayoutPageName,
} from './replay_page_layouts';
import { getSessionViewport, MOBILE_VIEWPORT } from '../viewports';

/** The document of the jsdom environment this file runs in; the package's type libs have no DOM. */
declare const document: DOMWindow['document'];

interface RrwebNode {
  type: number;
  tagName?: string;
  attributes?: Record<string, string>;
  textContent?: string;
  childNodes?: RrwebNode[];
}

const toHtml = (node: RrwebNode): string => {
  const children = (node.childNodes ?? []).map(toHtml).join('');
  switch (node.type) {
    case 0:
      return children;
    case 1:
      return '<!DOCTYPE html>';
    case 3:
      return node.textContent ?? '';
    default: {
      const attributes = Object.entries(node.attributes ?? {})
        .filter(([name]) => name !== '_cssText')
        .map(([name, value]) => `${name}="${value}"`)
        .join(' ');
      return node.tagName === 'style'
        ? `<style>${node.attributes?._cssText}</style>`
        : `<${node.tagName} ${attributes}>${children}</${node.tagName}>`;
    }
  }
};

describe('getReplayPageLayout', () => {
  it('has the Pay now button at the left of the payment form, at every viewport width', () => {
    expect(getReplayPageLayout('checkoutPayment', 390)?.['#pay-now']).toEqual({
      x: 41,
      y: 344,
      width: 200,
      height: 48,
    });
    [
      [1280, 396],
      [1366, 439],
      [1440, 476],
      [1920, 716],
    ].forEach(([width, x]) => {
      expect(getReplayPageLayout('checkoutPayment', width)?.['#pay-now']).toMatchObject({
        x,
        y: 344,
        width: 200,
      });
    });
  });

  it('keeps boxes inside the parent that they are positioned in', () => {
    const layout = getReplayPageLayout('checkoutPayment', 1440);
    expect(layout?.['div.accepted-cards > img:nth-child(2)']).toEqual({
      x: 476 + 56,
      y: 192,
      width: 48,
      height: 32,
    });
    // Right aligned: ends where the form does
    expect(layout?.['#apply-promo']).toMatchObject({ x: 460 + 520 - 16 - 96, width: 96 });
  });

  it('has no layout for the pages that have none', () => {
    expect(getReplayPageLayout('shopList', 1440)).toBeUndefined();
    expect(getReplayPageLayout('checkout', 1440)).toBeUndefined();
  });

  it('has every selector of the layout in the snapshot of its page', () => {
    (Object.keys(REPLAY_LAYOUT_PAGES) as ReplayLayoutPageName[]).forEach((page) => {
      // eslint-disable-next-line no-unsanitized/property -- the markup is the package's own fixture
      document.documentElement.innerHTML = toHtml(
        JSON.parse(REPLAY_PAGE_SNAPSHOTS[page].snapshotJson).node
      );
      const selectors = Object.keys(getReplayPageLayout(page, 1440) ?? {});
      expect(selectors.length).toBeGreaterThan(0);
      selectors.forEach((selector) => {
        expect([page, selector, document.querySelector(selector) !== null]).toEqual([
          page,
          selector,
          true,
        ]);
      });
    });
  });
});

describe('getSessionViewport', () => {
  it('uses a phone size for mobile browsers', () => {
    expect(getSessionViewport('any', true)).toEqual(MOBILE_VIEWPORT);
  });

  it('is the same for the same user agent, and varies over desktop sizes', () => {
    expect(getSessionViewport('Chrome/1', false)).toEqual(getSessionViewport('Chrome/1', false));
    const sizes = new Set(
      Array.from({ length: 40 }, (_, i) => getSessionViewport(`Chrome/${i}`, false).width)
    );
    expect(sizes.size).toBeGreaterThan(1);
  });
});
