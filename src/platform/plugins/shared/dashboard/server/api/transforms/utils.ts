/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EmbeddableStart } from '@kbn/embeddable-plugin/server';
import { LENS_EMBEDDABLE_TYPE } from '@kbn/lens-common';
import { ZodError } from '@kbn/zod';
import { stringifyZodError } from '@kbn/zod-helpers/v4';
import { embeddableService } from '../../kibana_services';

/** An error's message, with Zod errors made readable. */
export const getErrorMessage = (err: Error): string =>
  err instanceof ZodError ? stringifyZodError(err) : err.message;

/** The transforms of a panel type; Dashboard app requests use the Lens escape hatch. */
export const getPanelTransforms = (
  type: string,
  isDashboardAppRequest: boolean
): ReturnType<EmbeddableStart['getTransforms']> | undefined => {
  // Temporary escape hatch for lens as code
  // TODO remove when lens as code transforms are ready for production
  const transformType =
    type === LENS_EMBEDDABLE_TYPE && isDashboardAppRequest ? 'lens-dashboard-app' : type;
  return embeddableService?.getTransforms(transformType);
};
