/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The stack one bug leaves in each browser engine, as the engine wrote it: a TypeError read in a
 * method called from a `map` callback, in an async function, thrown from two builds of a bundle (its
 * hash, and so its lines, differ). Captured with Playwright from Chromium 159.0.8154.6,
 * Firefox 159.0 and WebKit 27.2, with the frames of the test harness cut off and the
 * origin replaced.
 */
export const BROWSER_STACKS = {
  // Qualifies a method (`Cart.price`, `Object.submit`), keeps native frames (`Array.map`), writes
  // the message first and stops at 10 frames
  chromium: {
    buildA: [
      "TypeError: Cannot read properties of undefined (reading 'value')",
      '    at Cart.price (https://shop.example.com/assets/app-DiwrgTda.js:3:35)',
      '    at https://shop.example.com/assets/app-DiwrgTda.js:2:50',
      '    at Array.map (<anonymous>)',
      '    at Cart.total (https://shop.example.com/assets/app-DiwrgTda.js:2:31)',
      '    at Object.submit (https://shop.example.com/assets/app-DiwrgTda.js:7:40)',
      '    at submitTransfer (https://shop.example.com/assets/app-DiwrgTda.js:9:45)',
      '    at loadPayees (https://shop.example.com/assets/app-DiwrgTda.js:11:63)',
      '    at async grabAsync (https://shop.example.com/assets/app-DiwrgTda.js:13:41)',
      '    at async window.runAll (https://shop.example.com/assets/app-DiwrgTda.js:18:15)',
    ].join('\n'),
    buildB: [
      "TypeError: Cannot read properties of undefined (reading 'value')",
      '    at Cart.price (https://shop.example.com/assets/app-Zq81xKpL.js:4:35)',
      '    at https://shop.example.com/assets/app-Zq81xKpL.js:3:50',
      '    at Array.map (<anonymous>)',
      '    at Cart.total (https://shop.example.com/assets/app-Zq81xKpL.js:3:31)',
      '    at Object.submit (https://shop.example.com/assets/app-Zq81xKpL.js:8:40)',
      '    at submitTransfer (https://shop.example.com/assets/app-Zq81xKpL.js:10:45)',
      '    at loadPayees (https://shop.example.com/assets/app-Zq81xKpL.js:12:63)',
      '    at async grabAsync (https://shop.example.com/assets/app-Zq81xKpL.js:14:41)',
      '    at async window.runAll (https://shop.example.com/assets/app-Zq81xKpL.js:19:15)',
    ].join('\n'),
  },
  // Names a method by itself, an anonymous callback after its caller (`total/<`), skips native
  // frames and marks an async one (`async*`)
  firefox: {
    buildA: [
      'price@https://shop.example.com/assets/app-DiwrgTda.js:3:17',
      'total/<@https://shop.example.com/assets/app-DiwrgTda.js:2:50',
      'total@https://shop.example.com/assets/app-DiwrgTda.js:2:31',
      'submit@https://shop.example.com/assets/app-DiwrgTda.js:7:40',
      'submitTransfer@https://shop.example.com/assets/app-DiwrgTda.js:9:45',
      'loadPayees@https://shop.example.com/assets/app-DiwrgTda.js:11:63',
      'async*window.runAll/out.async<@https://shop.example.com/assets/app-DiwrgTda.js:18:37',
      'grabAsync@https://shop.example.com/assets/app-DiwrgTda.js:13:47',
      'window.runAll@https://shop.example.com/assets/app-DiwrgTda.js:18:21',
    ].join('\n'),
    buildB: [
      'price@https://shop.example.com/assets/app-Zq81xKpL.js:4:17',
      'total/<@https://shop.example.com/assets/app-Zq81xKpL.js:3:50',
      'total@https://shop.example.com/assets/app-Zq81xKpL.js:3:31',
      'submit@https://shop.example.com/assets/app-Zq81xKpL.js:8:40',
      'submitTransfer@https://shop.example.com/assets/app-Zq81xKpL.js:10:45',
      'loadPayees@https://shop.example.com/assets/app-Zq81xKpL.js:12:63',
      'async*window.runAll/out.async<@https://shop.example.com/assets/app-Zq81xKpL.js:19:37',
      'grabAsync@https://shop.example.com/assets/app-Zq81xKpL.js:14:47',
      'window.runAll@https://shop.example.com/assets/app-Zq81xKpL.js:19:21',
    ].join('\n'),
  },
  // Names a method by itself and a native function without a file (`map@[native code]`), has no
  // name for an anonymous function, and no frame for a function that tail-calls (`total`)
  webkit: {
    buildA: [
      'price@https://shop.example.com/assets/app-DiwrgTda.js:3:34',
      'map@[native code]',
      'submit@https://shop.example.com/assets/app-DiwrgTda.js:7:45',
      'submitTransfer@https://shop.example.com/assets/app-DiwrgTda.js:9:51',
      'loadPayees@https://shop.example.com/assets/app-DiwrgTda.js:11:77',
      '@https://shop.example.com/assets/app-DiwrgTda.js:13:49',
      '@https://shop.example.com/assets/app-DiwrgTda.js:18:30',
    ].join('\n'),
    buildB: [
      'price@https://shop.example.com/assets/app-Zq81xKpL.js:4:34',
      'map@[native code]',
      'submit@https://shop.example.com/assets/app-Zq81xKpL.js:8:45',
      'submitTransfer@https://shop.example.com/assets/app-Zq81xKpL.js:10:51',
      'loadPayees@https://shop.example.com/assets/app-Zq81xKpL.js:12:77',
      '@https://shop.example.com/assets/app-Zq81xKpL.js:14:49',
      '@https://shop.example.com/assets/app-Zq81xKpL.js:19:30',
    ].join('\n'),
  },
} as const;
