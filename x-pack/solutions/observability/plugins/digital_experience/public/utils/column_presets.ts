/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RIGHT_ALIGNMENT } from '@elastic/eui';
import { columnPresetActions, type ColumnPreset } from '@kbn/shared-ux-column-presets';

// Every column has a fixed width and a single line, so filtering or longer values never resize
// the table or its rows.

/** A metric column, e.g. a count or a duration, right-aligned like APM's lists. */
export const metricColumnPreset: ColumnPreset = () => ({
  width: '8.5em',
  minWidth: '8.5em',
  className: 'eui-textNoWrap',
  align: RIGHT_ALIGNMENT,
});

/**
 * A metric sized to its content, for a table with `tableLayout="auto"` that has more columns than
 * fixed widths fit, e.g. a share with its count such as `0.513% (2,265)`.
 */
export const contentMetricColumnPreset: ColumnPreset = () => ({
  className: 'eui-textNoWrap',
  align: RIGHT_ALIGNMENT,
});

/** A row action with a short label, e.g. a menu button, where the shared actions preset fits an icon. */
export const textActionColumnPreset: ColumnPreset = () => ({
  ...columnPresetActions({}),
  width: '8em',
  minWidth: '8em',
});

/**
 * The application name, its source badge and the "+ Classic RUM" hint, whether a row has the hint
 * or not; long names are truncated.
 */
export const applicationColumnPreset: ColumnPreset = () => ({
  width: '28em',
  minWidth: '28em',
  className: 'eui-textNoWrap',
});

/** A short badge, e.g. an HTTP method or a resource type. */
export const badgeColumnPreset: ColumnPreset = () => ({
  width: '7em',
  minWidth: '7em',
  className: 'eui-textNoWrap',
});

/** An experience rating badge, e.g. "Frustrated", with room for the info icon in the header. */
export const ratingColumnPreset: ColumnPreset = () => ({
  width: '9.5em',
  minWidth: '9.5em',
  className: 'eui-textNoWrap',
});

/** A relative time such as "5 minutes ago". */
export const timeColumnPreset: ColumnPreset = () => ({
  width: '9em',
  minWidth: '9em',
  className: 'eui-textNoWrap',
});
