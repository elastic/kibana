/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The shapes the page objects and the rebuild fixtures share, so that neither has to import the other. */

export type YamlValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | YamlValue[]
  | { [key: string]: YamlValue };

export interface YamlObject {
  [key: string]: YamlValue;
}

export const isObject = (value: YamlValue): value is YamlObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** What the Date & time form of a scheduled trigger holds. */
export interface ScheduleFormShape {
  readonly repeat: 'daily' | 'weekly' | 'monthly';
  /** The rrule's `interval`: every N days, weeks or months. */
  readonly count: number;
  readonly tzid: string;
  /** `HH:mm` */
  readonly time: string;
  /** Daily and weekly rules. */
  readonly days?: readonly Weekday[];
  /** Monthly rules. */
  readonly monthDays?: readonly number[];
}
