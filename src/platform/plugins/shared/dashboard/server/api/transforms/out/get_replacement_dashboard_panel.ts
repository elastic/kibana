/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReplacementPanelContext } from '@kbn/embeddable-plugin/server';
import type { DashboardPanel } from '@kbn/as-code-dashboard-schema';
import { embeddableService } from '../../../kibana_services';
import { getPanelTransforms } from '../utils';

interface ReplacePanelOptions extends ReplacementPanelContext {
  isDashboardAppRequest: boolean;
}

/** Calls the panel type's `getReplacementPanel` hook and parses its result with the target type's schema, if any. */
export const getReplacementDashboardPanel = async (
  panel: DashboardPanel,
  { isDashboardAppRequest, ...context }: ReplacePanelOptions
): Promise<DashboardPanel | undefined> => {
  const replacement = await getPanelTransforms(
    panel.type,
    isDashboardAppRequest
  )?.getReplacementPanel?.(panel.config, context);
  if (!replacement) return;

  const { type, config } = replacement;
  const schema = embeddableService?.getTransforms(type)?.schema;
  return { ...panel, type, config: schema ? schema.parse(config) : config };
};
