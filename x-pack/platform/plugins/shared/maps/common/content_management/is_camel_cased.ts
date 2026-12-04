/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasCamelCasedSource } from './has_camel_cased_source';
import { hasCamelCasedStyle } from './has_camel_cased_style';

/**
 * Returns true if any layer has a source or style that still uses camelCase keys.
 */
export function isCamelCased(layerList: unknown[]) {
  return hasCamelCasedSource(layerList) || hasCamelCasedStyle(layerList);
}
