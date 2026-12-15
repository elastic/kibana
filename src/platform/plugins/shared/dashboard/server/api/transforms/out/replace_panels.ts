/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EmbeddableStart, ReplacementPanelContext } from '@kbn/embeddable-plugin/server';
import { LENS_EMBEDDABLE_TYPE } from '@kbn/lens-common';
import { ZodError } from '@kbn/zod';
import { stringifyZodError } from '@kbn/zod-helpers/v4';
import type { DashboardPanel, DashboardState } from '@kbn/as-code-dashboard-schema';
import { isDashboardSection } from '../../../../common';
import { embeddableService } from '../../../kibana_services';
import type { Warnings } from '../../types';

interface ReplacePanelOptions extends ReplacementPanelContext {
  isDashboardAppRequest: boolean;
}

/** The message of a panel transform error, with Zod errors made readable. */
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

/** The panel to read in place of an API-format panel, validated with its target type's schema, or undefined to keep it; throws when the hook or the validation fails. */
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

/** Replaces a dashboard's API-format panels, top level and in sections, dropping with a warning any panel whose replacement throws. */
export const replacePanels = async (
  panels: DashboardState['panels'] = [],
  options: ReplacePanelOptions
): Promise<{ panels: DashboardState['panels']; warnings: Warnings }> => {
  const warnings: Warnings = [];

  const replaceOrDrop = (items: DashboardPanel[]) =>
    Promise.all(
      items.map(async (panel): Promise<DashboardPanel[]> => {
        try {
          return [(await getReplacementDashboardPanel(panel, options)) ?? panel];
        } catch (err) {
          warnings.push({
            type: 'dropped_panel',
            panel_type: panel.type,
            panel_config: panel.config,
            message: `Unable to replace panel. Error: ${getErrorMessage(err)}`,
          });
          return [];
        }
      })
    ).then((results) => results.flat());

  const replacedPanels = await Promise.all(
    panels.map(async (item) =>
      isDashboardSection(item)
        ? [{ ...item, panels: await replaceOrDrop(item.panels) }]
        : replaceOrDrop([item])
    )
  );

  return { panels: replacedPanels.flat(), warnings };
};
