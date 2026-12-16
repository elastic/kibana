/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrafficScenario } from './types';

/**
 * An online shop:
 *
 *   storefront ──http──▶ cart ──────────────▶ (redis, postgres)
 *        │
 *        └──http──▶ checkout ──grpc──▶ payment ──▶ (postgres)
 *                      │
 *                      ├──grpc──▶ inventory ──▶ (postgres, redis)
 *                      └──kafka─▶ fulfillment ─▶ (kafka, mongodb)
 *
 * Four runtimes, so the logs mix JSON, logfmt and plain-text formats the way a real fleet does.
 */
export const ECOMMERCE_SCENARIO: TrafficScenario = {
  id: 'ecommerce',
  description: 'An online shop: storefront, cart, checkout, payment, inventory, fulfillment.',
  entryService: 'storefront',
  faultyService: 'payment',
  entryOperations: [
    { method: 'GET', route: '/products/{id}' },
    { method: 'POST', route: '/cart/items', calls: 'cart' },
    { method: 'GET', route: '/cart', calls: 'cart' },
    { method: 'POST', route: '/checkout', calls: 'checkout' },
  ],
  businessEvent: {
    entity: 'order',
    route: '/checkout',
    successStatuses: ['paid', 'paid', 'paid', 'shipped'],
    failureStatus: 'payment_declined',
    index: 'logs-orders-default',
  },
  serviceGraph: {
    services: [
      {
        name: 'storefront',
        runtime: 'node',
        version: '3.2.0',
        infraDeps: ['redis'],
        namespace: 'shop-web',
        messages: {
          success: ['Page rendered', 'Product listing served', 'Session established'],
          error: [
            'Failed to render product page: upstream catalog request failed',
            'Checkout request failed: order could not be placed',
          ],
        },
      },
      {
        name: 'cart',
        runtime: 'go',
        version: '2.5.1',
        infraDeps: ['redis', 'postgres'],
        namespace: 'shop-backend',
        messages: {
          success: ['Cart updated', 'Item added to cart', 'Cart retrieved from cache'],
          error: [
            'Cart persistence failed: cache write rejected under memory pressure',
            'Cart reconciliation failed: stale cart version conflict',
          ],
        },
      },
      {
        name: 'checkout',
        runtime: 'java',
        version: '4.0.3',
        infraDeps: ['postgres', 'kafka'],
        namespace: 'shop-backend',
        messages: {
          success: ['Checkout completed', 'Order created', 'Checkout saga committed'],
          error: [
            'Checkout saga aborted: payment authorization step failed',
            'Order persistence failed: database transaction rolled back after timeout',
          ],
        },
      },
      {
        name: 'payment',
        runtime: 'python',
        version: '1.9.4',
        infraDeps: ['postgres'],
        namespace: 'shop-payments',
        messages: {
          success: ['Payment authorized', 'Transaction captured', 'Refund processed'],
          error: [
            'Payment authorization timeout: acquiring bank unreachable after 30s',
            'Card tokenization failed: vault returned an unexpected error',
            'Transaction declined: risk threshold exceeded, held for manual review',
          ],
        },
      },
      {
        name: 'inventory',
        runtime: 'go',
        version: '2.1.0',
        infraDeps: ['postgres', 'redis'],
        namespace: 'shop-backend',
        messages: {
          success: ['Stock reserved', 'Inventory level read', 'Reservation released'],
          error: [
            'Stock reservation failed: insufficient quantity for SKU',
            'Inventory read failed: replica lag exceeded threshold',
          ],
        },
      },
      {
        name: 'fulfillment',
        runtime: 'node',
        version: '1.4.2',
        infraDeps: ['kafka', 'mongodb'],
        namespace: 'shop-backend',
        messages: {
          success: ['Shipment scheduled', 'Carrier label created', 'Order marked as shipped'],
          error: [
            'Shipment scheduling failed: carrier API returned 503',
            'Order event could not be processed: malformed payload',
          ],
        },
      },
    ],
    edges: [
      { source: 'storefront', target: 'cart', protocol: 'http' },
      { source: 'storefront', target: 'checkout', protocol: 'http' },
      { source: 'checkout', target: 'payment', protocol: 'grpc' },
      { source: 'checkout', target: 'inventory', protocol: 'grpc' },
      { source: 'checkout', target: 'fulfillment', protocol: 'kafka' },
    ],
  },
};
