/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { HttpSetup } from '@kbn/core/public';
import { KIBANA_DYNAMIC_VALUE_TYPES, type KibanaDynamicValueType } from '../../../common/constants';
import { isRecord } from '../../../common/utils/record_utils';
import { ListComponent } from '../autocomplete/components/list_component';
import type { SharedComponent } from '../autocomplete/components/shared_component';

const REFRESH_INTERVAL_MS = 30_000;
const RULES_PER_PAGE = 100;
const MAX_RULE_PAGES = 5;

const extractIdsFromArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const ids: string[] = [];
  for (const item of value) {
    if (isRecord(item) && typeof item.id === 'string' && item.id.length > 0) {
      ids.push(item.id);
    }
  }
  return Array.from(new Set(ids));
};

const fetchRuleIds = async (http: HttpSetup): Promise<string[]> => {
  const ids: string[] = [];
  for (let page = 1; page <= MAX_RULE_PAGES; page++) {
    const response: unknown = await http.get('/api/alerting/rules/_find', {
      query: { page, per_page: RULES_PER_PAGE },
    });
    if (!isRecord(response) || !Array.isArray(response.data)) {
      break;
    }
    ids.push(...extractIdsFromArray(response.data));
    const total = typeof response.total === 'number' ? response.total : 0;
    if (response.data.length < RULES_PER_PAGE || page * RULES_PER_PAGE >= total) {
      break;
    }
  }
  return Array.from(new Set(ids));
};

const VALUE_TYPE_SET = new Set<string>(Object.values(KIBANA_DYNAMIC_VALUE_TYPES));

const isKibanaDynamicValueType = (value: string): value is KibanaDynamicValueType =>
  VALUE_TYPE_SET.has(value);

/**
 * Lazily loads cluster-specific Kibana resource IDs (spaces, data views,
 * connectors, rules) to power dynamic path-parameter autocomplete for `kbn:` URLs.
 */
export class KibanaValuesProvider {
  private http: HttpSetup | undefined;
  private values: Record<KibanaDynamicValueType, string[]> = {
    [KIBANA_DYNAMIC_VALUE_TYPES.SPACE_ID]: [],
    [KIBANA_DYNAMIC_VALUE_TYPES.DATA_VIEW_ID]: [],
    [KIBANA_DYNAMIC_VALUE_TYPES.CONNECTOR_ID]: [],
    [KIBANA_DYNAMIC_VALUE_TYPES.RULE_ID]: [],
  };
  private lastFetchedAt = 0;
  private inFlight: Promise<void> | undefined;

  public setHttp(http: HttpSetup | undefined): void {
    this.http = http;
  }

  public getValues(type: KibanaDynamicValueType): string[] {
    return this.values[type];
  }

  public ensureLoaded(): Promise<void> {
    if (!this.http) {
      return Promise.resolve();
    }
    if (this.inFlight) {
      return this.inFlight;
    }
    if (this.lastFetchedAt > 0 && Date.now() - this.lastFetchedAt < REFRESH_INTERVAL_MS) {
      return Promise.resolve();
    }

    const http = this.http;
    this.inFlight = this.refresh(http).finally(() => {
      this.inFlight = undefined;
      this.lastFetchedAt = Date.now();
    });
    return this.inFlight;
  }

  public createComponentFactories() {
    return {
      getComponent: (name: string) => {
        if (!isKibanaDynamicValueType(name)) {
          return undefined;
        }
        return (part: string, parent?: SharedComponent) =>
          new ListComponent(part, () => this.getValues(name), parent, false, true);
      },
    };
  }

  public reset(): void {
    this.http = undefined;
    this.lastFetchedAt = 0;
    this.inFlight = undefined;
    this.values = {
      [KIBANA_DYNAMIC_VALUE_TYPES.SPACE_ID]: [],
      [KIBANA_DYNAMIC_VALUE_TYPES.DATA_VIEW_ID]: [],
      [KIBANA_DYNAMIC_VALUE_TYPES.CONNECTOR_ID]: [],
      [KIBANA_DYNAMIC_VALUE_TYPES.RULE_ID]: [],
    };
  }

  private async refresh(http: HttpSetup): Promise<void> {
    const [spaces, dataViews, connectors, rules] = await Promise.allSettled([
      http.get<unknown>('/api/spaces/space').then(extractIdsFromArray),
      http
        .get<unknown>('/api/data_views')
        .then((res) => (isRecord(res) ? extractIdsFromArray(res.data_view) : [])),
      http.get<unknown>('/api/actions/connectors').then(extractIdsFromArray),
      fetchRuleIds(http),
    ]);

    if (spaces.status === 'fulfilled') {
      this.values[KIBANA_DYNAMIC_VALUE_TYPES.SPACE_ID] = spaces.value;
    }
    if (dataViews.status === 'fulfilled') {
      this.values[KIBANA_DYNAMIC_VALUE_TYPES.DATA_VIEW_ID] = dataViews.value;
    }
    if (connectors.status === 'fulfilled') {
      this.values[KIBANA_DYNAMIC_VALUE_TYPES.CONNECTOR_ID] = connectors.value;
    }
    if (rules.status === 'fulfilled') {
      this.values[KIBANA_DYNAMIC_VALUE_TYPES.RULE_ID] = rules.value;
    }
  }
}
