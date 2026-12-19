/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DrilldownTransforms } from '@kbn/embeddable-plugin/common';
import { getTransformIn } from './get_transform_in';
import type { TransformRegisteredSourceIn } from '../../content_management/transform_map_attributes_in';
import type { TransformRegisteredSourceOut } from '../../content_management/transform_source_out';
import { getTransformOut } from './get_transform_out';

export function getTransforms(
  drilldownTransforms: DrilldownTransforms,
  transformRegisteredSourceIn: TransformRegisteredSourceIn,
  transformRegisteredSourceOut: TransformRegisteredSourceOut
) {
  return {
    transformIn: getTransformIn(drilldownTransforms.transformIn, transformRegisteredSourceIn),
    transformOut: getTransformOut(drilldownTransforms.transformOut, transformRegisteredSourceOut),
  };
}
