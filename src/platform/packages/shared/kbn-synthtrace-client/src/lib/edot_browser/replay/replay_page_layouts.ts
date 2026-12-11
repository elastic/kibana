/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Pages of the replay that are laid out from a table of named elements with a position and a size,
 * so that the clicks of a session and the replay of the page agree on where each element is.
 * `buildLayoutPageSnapshot` turns a page into an rrweb snapshot with every element placed
 * absolutely on a centered stage, and `getReplayPageLayout` gives the boxes the same table puts them
 * at, for a viewport width.
 */

/** A size: pixels, or the stage's width minus the pixels. */
export type LayoutLength = number | { fill: number };
/** A horizontal position: pixels from the left of the parent, or from its right edge. */
export type LayoutOffset = number | { right: number };

export interface ReplayElementSpec {
  tag: string;
  id?: string;
  className?: string;
  text?: string;
  /** Written as the `type` attribute of an input. */
  inputType?: string;
  /**
   * The CSS selector that the click records of the element carry. Elements with one are in the
   * layout.
   */
  selector?: string;
  /** Position and size, relative to the parent element. */
  x: LayoutOffset;
  y: number;
  width: LayoutLength;
  height: number;
  children?: readonly ReplayElementSpec[];
}

export interface ReplayPageSpec {
  title: string;
  /** Height of the content: what the page adds below it is the filler of the snapshot. */
  stageHeight: number;
  elements: readonly ReplayElementSpec[];
}

/** A box of a rendered replay page, in CSS pixels from the top left of the document. */
export interface ReplayElementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the replay player lays out for the page, by the selector the click records carry. */
export type ReplayPageLayout = Readonly<Record<string, ReplayElementRect>>;

/** Width of the stage: a phone-sized one below this viewport width. */
export const DESKTOP_STAGE_WIDTH = 520;
export const MOBILE_STAGE_WIDTH = 340;
export const MOBILE_MAX_VIEWPORT_WIDTH = 570;

export const getStageWidth = (viewportWidth: number): number =>
  viewportWidth <= MOBILE_MAX_VIEWPORT_WIDTH ? MOBILE_STAGE_WIDTH : DESKTOP_STAGE_WIDTH;

const link = (
  className: string,
  text: string,
  x: LayoutOffset,
  y: number,
  width: LayoutLength,
  height: number,
  selector?: string
): ReplayElementSpec => ({ tag: 'a', className, text, x, y, width, height, selector });

const header = (): ReplayElementSpec => ({
  tag: 'header',
  className: 'site-header',
  x: 0,
  y: 0,
  width: { fill: 0 },
  height: 56,
  children: [
    link('logo', 'Trail&Co', 12, 12, 96, 32),
    {
      tag: 'nav',
      className: 'main-nav',
      x: 120,
      y: 12,
      width: { fill: 132 },
      height: 32,
      children: [
        link('', 'Shop', 0, 0, 56, 32, 'nav.main-nav > a:nth-child(1)'),
        link('', 'Deals', 60, 0, 56, 32, 'nav.main-nav > a:nth-child(2)'),
        link('', 'Cart', 120, 0, 56, 32, 'nav.main-nav > a:nth-child(3)'),
      ],
    },
  ],
});

const heading = (text: string): ReplayElementSpec => ({
  tag: 'h1',
  text,
  x: 16,
  y: 72,
  width: { fill: 32 },
  height: 32,
});

const field = (id: string, label: string, y: number): ReplayElementSpec[] => [
  { tag: 'label', text: label, x: 16, y, width: 200, height: 20 },
  {
    tag: 'input',
    id,
    inputType: 'text',
    selector: `#${id}`,
    x: 16,
    y: y + 24,
    width: { fill: 32 },
    height: 40,
  },
];

const button = (
  id: string,
  text: string,
  x: LayoutOffset,
  y: number,
  width: number,
  height = 48
): ReplayElementSpec => ({ tag: 'button', id, text, selector: `#${id}`, x, y, width, height });

/**
 * The pages of the checkout-web demo shop, from its home page to the order result. Their element
 * selectors are the ones of the click targets of the demo app.
 */
export const REPLAY_LAYOUT_PAGES = {
  shopHome: {
    title: 'Trail&Co',
    stageHeight: 640,
    elements: [
      header(),
      {
        tag: 'section',
        className: 'hero',
        x: 0,
        y: 72,
        width: { fill: 0 },
        height: 260,
        children: [
          {
            tag: 'img',
            selector: 'section.hero > img',
            x: 0,
            y: 0,
            width: { fill: 0 },
            height: 150,
          },
          link('cta', 'Shop now', 16, 170, 140, 44, 'section.hero > a.cta'),
        ],
      },
      {
        tag: 'div',
        className: 'product-card',
        text: 'Trail running shoes',
        x: 16,
        y: 348,
        width: { fill: 32 },
        height: 220,
      },
    ],
  },
  shopProduct: {
    title: 'Trail running shoes',
    stageHeight: 700,
    elements: [
      header(),
      {
        tag: 'div',
        className: 'gallery',
        x: 0,
        y: 72,
        width: { fill: 0 },
        height: 260,
        children: [
          {
            tag: 'img',
            selector: 'div.gallery > img:nth-child(1)',
            x: 0,
            y: 0,
            width: { fill: 0 },
            height: 260,
          },
        ],
      },
      { tag: 'h1', text: 'Trail running shoes', x: 16, y: 348, width: { fill: 32 }, height: 32 },
      { tag: 'span', className: 'price', text: '$129.00', x: 16, y: 388, width: 120, height: 24 },
      button('add-to-cart', 'Add to cart', 16, 432, 200),
    ],
  },
  shopCart: {
    title: 'Your cart',
    stageHeight: 640,
    elements: [
      header(),
      heading('Your cart'),
      {
        tag: 'div',
        className: 'cart-summary',
        text: 'Trail running shoes, 1 x $129.00',
        x: 16,
        y: 120,
        width: { fill: 32 },
        height: 120,
      },
      link('checkout-button', 'Checkout', 16, 264, { fill: 32 }, 48, 'a.checkout-button'),
    ],
  },
  checkoutShipping: {
    title: 'Shipping',
    stageHeight: 700,
    elements: [
      header(),
      heading('Shipping'),
      ...field('address-line-1', 'Address', 116),
      ...field('city', 'City', 196),
      button('continue-to-payment', 'Continue to payment', 16, 292, 200),
    ],
  },
  checkoutPayment: {
    title: 'Payment',
    stageHeight: 760,
    elements: [
      header(),
      heading('Payment'),
      ...field('card', 'Card number', 116),
      {
        tag: 'div',
        className: 'accepted-cards',
        x: 16,
        y: 192,
        width: { fill: 32 },
        height: 32,
        children: [0, 1, 2].map(
          (index): ReplayElementSpec => ({
            tag: 'img',
            selector: `div.accepted-cards > img:nth-child(${index + 1})`,
            x: index * 56,
            y: 0,
            width: 48,
            height: 32,
          })
        ),
      },
      { tag: 'label', text: 'Promo code', x: 16, y: 244, width: 200, height: 20 },
      {
        tag: 'input',
        id: 'promo',
        inputType: 'text',
        x: 16,
        y: 268,
        width: { fill: 144 },
        height: 40,
      },
      button('apply-promo', 'Apply', { right: 16 }, 268, 96, 40),
      button('pay-now', 'Pay now', 16, 344, 200),
      { tag: 'div', id: 'status', x: 16, y: 408, width: { fill: 32 }, height: 24 },
    ],
  },
  checkoutConfirmation: {
    title: 'Order confirmed',
    stageHeight: 640,
    elements: [
      header(),
      { ...heading('Thank you for your order'), id: 'order-status', y: 80 },
      {
        tag: 'div',
        className: 'order-summary',
        text: 'Order 48213: Trail running shoes, 1 x $129.00',
        x: 16,
        y: 140,
        width: { fill: 32 },
        height: 160,
      },
      link('continue-shopping', 'Continue shopping', 16, 324, 200, 44, 'a.continue-shopping'),
    ],
  },
} as const satisfies Record<string, ReplayPageSpec>;

export type ReplayLayoutPageName = keyof typeof REPLAY_LAYOUT_PAGES;

const resolveLength = (length: LayoutLength, stageWidth: number): number =>
  typeof length === 'number' ? length : stageWidth - length.fill;

const collectBoxes = (
  elements: readonly ReplayElementSpec[],
  origin: { x: number; y: number; width: number },
  stageWidth: number,
  into: Record<string, ReplayElementRect>
) => {
  elements.forEach((element) => {
    const width = resolveLength(element.width, origin.width);
    const x = origin.x + (typeof element.x === 'number' ? element.x : origin.width - element.x.right - width);
    const y = origin.y + element.y;
    if (element.selector !== undefined) {
      into[element.selector] = { x, y, width, height: element.height };
    }
    if (element.children) {
      collectBoxes(element.children, { x, y, width }, stageWidth, into);
    }
  });
};

const isLayoutPage = (page: string): page is ReplayLayoutPageName => page in REPLAY_LAYOUT_PAGES;

/**
 * The boxes of the elements of a page at a viewport width, by the CSS selector that click records
 * use. Pages without a layout get none, and their clicks are spread over the page.
 */
export const getReplayPageLayout = (
  page: string,
  viewportWidth: number
): ReplayPageLayout | undefined => {
  if (!isLayoutPage(page)) {
    return undefined;
  }
  const stageWidth = getStageWidth(viewportWidth);
  const boxes: Record<string, ReplayElementRect> = {};
  collectBoxes(
    REPLAY_LAYOUT_PAGES[page].elements,
    { x: Math.floor((viewportWidth - stageWidth) / 2), y: 0, width: stageWidth },
    stageWidth,
    boxes
  );
  return boxes;
};
