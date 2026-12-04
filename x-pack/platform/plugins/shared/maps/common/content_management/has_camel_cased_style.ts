/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Single word keys, such as `icon` and `color`, are the same in camelCase and snake_case.
// Only keys that differ between the two cases can identify a camelCase style.
const CAMEL_CASED_STYLE_KEYS = ['isTimeAware', 'colorRampName'];
const CAMEL_CASED_STYLE_PROPERTY_KEYS = [
  'symbolizeAs',
  'fillColor',
  'lineColor',
  'lineWidth',
  'iconSize',
  'iconOrientation',
  'labelText',
  'labelZoomRange',
  'labelColor',
  'labelSize',
  'labelBorderColor',
  'labelBorderSize',
  'labelPosition',
];

function isCamelCasedStyle(style: unknown) {
  if (!style || typeof style !== 'object') return false;
  const { properties } = style as { properties?: unknown };
  return (
    CAMEL_CASED_STYLE_KEYS.some((key) => key in style) ||
    (!!properties &&
      typeof properties === 'object' &&
      CAMEL_CASED_STYLE_PROPERTY_KEYS.some((key) => key in properties))
  );
}

/**
 * Returns true if any layer has a style that still uses camelCase keys.
 */
export function hasCamelCasedStyle(layerList: unknown[]) {
  return layerList.some((layer) => isCamelCasedStyle((layer as { style?: unknown } | null)?.style));
}
