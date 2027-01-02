/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, boundedString, lazySchema } from '@kbn/zod/v4';
import type {
  IScopedClusterClient,
  IUiSettingsClient,
  KibanaRequest,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import type { LicensingApiRequestHandlerContext } from '@kbn/licensing-plugin/server';
import { flatten } from 'lodash';

export const alertDetailsContextSchema = lazySchema(() =>
  z.object({
    alert_started_at: boundedString({ maxLength: 128 }),
    // alert fields used for log rate analysis
    alert_rule_parameter_time_size: boundedString({ maxLength: 64 }).optional(),
    alert_rule_parameter_time_unit: boundedString({ maxLength: 64 }).optional(),

    // apm fields
    'service.name': boundedString({ maxLength: 512 }).optional(),
    'service.environment': boundedString({ maxLength: 512 }).optional(),
    'transaction.type': boundedString({ maxLength: 512 }).optional(),
    'transaction.name': boundedString({ maxLength: 1024 }).optional(),

    // infrastructure fields
    'host.name': boundedString({ maxLength: 512 }).optional(),
    'container.id': boundedString({ maxLength: 512 }).optional(),
    'kubernetes.pod.name': boundedString({ maxLength: 512 }).optional(),
  })
);

export type AlertDetailsContextualInsightsHandlerQuery = z.infer<typeof alertDetailsContextSchema>;

export interface AlertDetailsContextualInsight {
  key: string;
  description: string;
  data: unknown;
}

export interface AlertDetailsContextualInsightsRequestContext {
  request: KibanaRequest;
  core: Promise<{
    elasticsearch: {
      client: IScopedClusterClient;
    };
    uiSettings: {
      client: IUiSettingsClient;
      globalClient: IUiSettingsClient;
    };
    savedObjects: {
      client: SavedObjectsClientContract;
    };
  }>;
  licensing: Promise<LicensingApiRequestHandlerContext>;
}
export type AlertDetailsContextualInsightsHandler = (
  context: AlertDetailsContextualInsightsRequestContext,
  query: AlertDetailsContextualInsightsHandlerQuery
) => Promise<AlertDetailsContextualInsight[]>;

export class AlertDetailsContextualInsightsService {
  private handlers: AlertDetailsContextualInsightsHandler[] = [];

  constructor() {}

  registerHandler(handler: AlertDetailsContextualInsightsHandler) {
    this.handlers.push(handler);
  }

  async getAlertDetailsContext(
    context: AlertDetailsContextualInsightsRequestContext,
    query: AlertDetailsContextualInsightsHandlerQuery
  ): Promise<AlertDetailsContextualInsight[]> {
    if (this.handlers.length === 0) {
      return [];
    }

    const results = await Promise.all(
      this.handlers.map(async (handler) => {
        try {
          return await handler(context, query);
        } catch (error) {
          console.error(`Error: Could not get alert context from handler`, error);
          return [];
        }
      })
    );

    return flatten(results);
  }
}
