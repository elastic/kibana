/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { edotBrowser, type EdotBrowserPage } from '@kbn/synthtrace-client';

/**
 * The shopping path of checkout-web, for the funnel and journey demos: home, product, cart, then
 * the checkout steps. Every session of the app follows one of the journeys below, so each step of
 * the funnel loses a share of the visitors, and the largest loss is at the payment step.
 */
const HOME = '/';
const PRODUCT_ROUTE = '/products/{name}';
const PRODUCT_SLUGS = ['trail-running-shoes', 'waterproof-trail-jacket', 'hydration-vest'] as const;
const CART = '/cart';
const SHIPPING = '/checkout/shipping';
const PAYMENT = '/checkout/payment';
const CONFIRMATION = '/checkout/confirmation';

/** The pages before the checkout, on the origin of checkout-web. */
export const checkoutShoppingPages = (origin: string): EdotBrowserPage[] => [
  {
    path: HOME,
    resources: [{ path: '/assets/img/home/hero.webp', initiatorType: 'img', sizeBytes: 140_000 }],
    requests: [{ method: 'GET', url: `${origin}/api/promotions` }],
    clickTargets: [
      { tagName: 'A', cssSelector: 'section.hero > a.cta' },
      { tagName: 'A', cssSelector: 'nav.main-nav > a:nth-child(1)' },
    ],
  },
  ...PRODUCT_SLUGS.map(
    (slug): EdotBrowserPage => ({
      path: `/products/${slug}`,
      route: PRODUCT_ROUTE,
      requests: [{ method: 'GET', url: `${origin}/api/products/${slug}` }],
      clickTargets: [
        {
          tagName: 'BUTTON',
          cssSelector: '#add-to-cart',
          otelAttributes: { action: 'add-to-cart' },
          request: { method: 'POST', url: `${origin}/api/cart/items` },
        },
        { tagName: 'IMG', cssSelector: 'div.gallery > img:nth-child(1)' },
      ],
    })
  ),
  {
    path: CART,
    requests: [{ method: 'GET', url: `${origin}/api/cart` }],
    clickTargets: [{ tagName: 'A', cssSelector: 'a.checkout-button' }],
  },
];

/** A path through the site, as the route of each page, and how many sessions take it. */
interface CheckoutJourney {
  routes: readonly string[];
  weight: number;
}

/**
 * Where sessions go. About 2 in 10 buy; the rest leave at every step, most of them at the payment
 * step, and a few browse back and forth or land on a product page directly.
 */
export const CHECKOUT_JOURNEYS: readonly CheckoutJourney[] = [
  { routes: [HOME, PRODUCT_ROUTE, CART, SHIPPING, PAYMENT, CONFIRMATION], weight: 20 },
  { routes: [HOME, PRODUCT_ROUTE, CART, SHIPPING, PAYMENT], weight: 22 },
  { routes: [HOME, PRODUCT_ROUTE, CART, SHIPPING], weight: 12 },
  { routes: [HOME, PRODUCT_ROUTE, CART], weight: 14 },
  { routes: [HOME, PRODUCT_ROUTE], weight: 12 },
  { routes: [HOME], weight: 8 },
  { routes: [HOME, PRODUCT_ROUTE, HOME, PRODUCT_ROUTE], weight: 4 },
  { routes: [PRODUCT_ROUTE, CART, SHIPPING, PAYMENT, CONFIRMATION], weight: 4 },
  { routes: [PRODUCT_ROUTE, CART, SHIPPING, PAYMENT], weight: 2 },
  { routes: [PRODUCT_ROUTE], weight: 2 },
];

/** The pages of one session, drawn from `random`: a product route is one of the product pages. */
export const pickCheckoutJourney = (random: () => number): string[] => {
  const { routes } = edotBrowser.pickWeighted(random, CHECKOUT_JOURNEYS, ({ weight }) => weight);
  return routes.map((route) =>
    route === PRODUCT_ROUTE
      ? `/products/${PRODUCT_SLUGS[Math.floor(random() * PRODUCT_SLUGS.length)]}`
      : route
  );
};
