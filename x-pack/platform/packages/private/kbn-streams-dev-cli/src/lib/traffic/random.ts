/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import seedrandom from 'seedrandom';

/** A source of numbers in [0, 1), so tests and `--seed` can make runs repeatable. */
export type Random = () => number;

export const createSeededRandom = (seed: number): Random => seedrandom(String(seed));

/** Random bytes as lowercase hex: 16 make a trace id, 8 a span id. */
export const randomHex = (bytes: number, random: Random): string =>
  Array.from({ length: bytes }, () =>
    Math.floor(random() * 256)
      .toString(16)
      .padStart(2, '0')
  ).join('');

/** One element of a list, each as likely as the next. */
export const pickOne = <T>(items: readonly T[], random: Random): T =>
  items[Math.floor(random() * items.length)];
