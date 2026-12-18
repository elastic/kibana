/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parsePageRef, pathOfPageRef, routeKeyOfPageRef } from './page_ref';

describe('parsePageRef', () => {
  it('splits the route from the URL', () => {
    expect(parsePageRef('/orders/{id}\thttps://shop.example/orders/7?x=1')).toEqual({
      route: '/orders/{id}',
      url: 'https://shop.example/orders/7?x=1',
    });
  });

  it('has no route when the page reports none, or when the reference is a plain URL', () => {
    expect(parsePageRef('\thttps://shop.example/')).toEqual({
      route: null,
      url: 'https://shop.example/',
    });
    expect(parsePageRef('https://shop.example/')).toEqual({
      route: null,
      url: 'https://shop.example/',
    });
  });

  it('has neither for a visit that reports no URL', () => {
    expect(parsePageRef('\t')).toEqual({ route: null, url: null });
    expect(parsePageRef('')).toEqual({ route: null, url: null });
  });
});

describe('pathOfPageRef', () => {
  it('labels the URL as the journey does, whatever the route', () => {
    expect(pathOfPageRef('/orders/{id}\thttps://shop.example/orders/7?x=1')).toBe('/orders/7');
    expect(pathOfPageRef('\thttps://shop.example/app#/orders/7')).toBe('/orders/7');
    expect(pathOfPageRef('\t')).toBeNull();
  });
});

describe('routeKeyOfPageRef', () => {
  it('is the route, else the path of the URL', () => {
    expect(routeKeyOfPageRef('/orders/{id}\thttps://shop.example/orders/7')).toBe('/orders/{id}');
    expect(routeKeyOfPageRef('\thttps://shop.example/cart?a=1')).toBe('/cart');
    expect(routeKeyOfPageRef('\t')).toBeNull();
  });
});
