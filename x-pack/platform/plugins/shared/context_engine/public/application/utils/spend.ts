/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const formatUsd = (amount: number): string =>
  new Intl.NumberFormat(i18n.getLocale(), { style: 'currency', currency: 'USD' }).format(amount);

export const formatTokens = (tokens: number): string =>
  new Intl.NumberFormat(i18n.getLocale(), { notation: 'compact' }).format(tokens);

const formatUtcDate = (date: Date): string =>
  new Intl.DateTimeFormat(i18n.getLocale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(date);

/** The dates of a spend period: its first day, its last day (the end is exclusive) and the reset day. */
export const formatPeriodDates = ({ start, end }: { start: string; end: string }) => ({
  start: formatUtcDate(new Date(start)),
  end: formatUtcDate(new Date(new Date(end).getTime() - 1)),
  reset: formatUtcDate(new Date(end)),
});
