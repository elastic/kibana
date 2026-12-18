/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isPlainObject } from 'lodash';
import type { ChangeHistoryDocument } from '@kbn/change-history';
import type {
  InsightsProvider,
  RawVersionMetrics,
  VersionFieldChange,
} from '@kbn/change-history-insights-plugin/server';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { i18n } from '@kbn/i18n';
import { ALERTING_V2_INSIGHTS_PROVIDER_ID } from '../../../common/rule_changes_history_constants';
import { computeChanges } from '../rule_changes_history/compute_changes';
import {
  RULE_CHANGES_HISTORY_DATASET,
  RULE_CHANGES_HISTORY_MODULE,
  RULE_CHANGES_HISTORY_OBJECT_TYPE,
} from '../rule_changes_history/constants';
import type { RulesClient } from '../rules_client';
import { ALERTING_V2_API_PRIVILEGES } from '../security/privileges';

export interface AlertingInsightsProviderDeps {
  readonly getRulesClient: (request: KibanaRequest) => Pick<RulesClient, 'getRule'>;
  readonly getInternalEsClient: () => ElasticsearchClient;
}

/** Below this many events across both versions, a percent change is noise rather than signal. */
const MIN_ALERT_METRIC_SAMPLE_COUNT = 5;

const MAX_FIELD_CHANGES = 10;
const MAX_DIFF_VALUE_LENGTH = 200;

const FIELDS_BUMPED_ON_EVERY_SAVE: ReadonlySet<string> = new Set([
  'version',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
]);

interface WindowBucket {
  readonly breached: { readonly doc_count: number };
  readonly recovered: { readonly doc_count: number };
  readonly unique_alerts: { readonly value: number };
}

interface WindowAggregations {
  readonly windows: {
    readonly buckets: Readonly<Record<string, WindowBucket | undefined>>;
  };
}

const summarizeChange = (
  current: ChangeHistoryDocument,
  previous?: ChangeHistoryDocument
): string | undefined => {
  if (!previous) {
    return i18n.translate('xpack.alertingV2.changeHistoryInsights.createdSummary', {
      defaultMessage: 'Created',
    });
  }

  const changes = computeChanges(current.object.snapshot, previous.object.snapshot);
  const fields = Object.keys(changes?.summary ?? {}).filter(
    (field) => !FIELDS_BUMPED_ON_EVERY_SAVE.has(field)
  );
  if (fields.length === 0) {
    return undefined;
  }

  return i18n.translate('xpack.alertingV2.changeHistoryInsights.updatedSummary', {
    defaultMessage: 'Updated {fields}',
    values: { fields: fields.join(', ') },
  });
};

const truncateValue = (value: string): string =>
  value.length > MAX_DIFF_VALUE_LENGTH ? `${value.slice(0, MAX_DIFF_VALUE_LENGTH)}…` : value;

const formatDiffValue = (value: unknown): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string') {
    return truncateValue(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value);
  }
  return truncateValue(JSON.stringify(value));
};

const isMaskedPath = (path: string, maskedPaths: ReadonlySet<string>): boolean => {
  for (const masked of maskedPaths) {
    if (path === masked || path.startsWith(`${masked}.`) || masked.startsWith(`${path}.`)) {
      return true;
    }
  }
  return false;
};

const collectFieldChanges = ({
  patch,
  current,
  previous,
  maskedPaths,
  prefix,
  output,
}: {
  readonly patch: Record<string, unknown>;
  readonly current: Record<string, unknown>;
  readonly previous: Record<string, unknown>;
  readonly maskedPaths: ReadonlySet<string>;
  readonly prefix: string;
  readonly output: VersionFieldChange[];
}): void => {
  for (const [key, patchValue] of Object.entries(patch)) {
    if (output.length >= MAX_FIELD_CHANGES) {
      return;
    }
    if (prefix === '' && FIELDS_BUMPED_ON_EVERY_SAVE.has(key)) {
      continue;
    }
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (isMaskedPath(path, maskedPaths)) {
      continue;
    }

    const currentValue = current[key];
    const previousValue = previous[key];
    if (isPlainObject(patchValue) && isPlainObject(currentValue) && isPlainObject(previousValue)) {
      collectFieldChanges({
        patch: patchValue as Record<string, unknown>,
        current: currentValue as Record<string, unknown>,
        previous: previousValue as Record<string, unknown>,
        maskedPaths,
        prefix: path,
        output,
      });
      continue;
    }

    const before = formatDiffValue(previousValue);
    const after = formatDiffValue(currentValue);
    output.push({
      path,
      ...(before !== undefined ? { before } : {}),
      ...(after !== undefined ? { after } : {}),
    });
  }
};

const describeChanges = (
  current: ChangeHistoryDocument,
  previous?: ChangeHistoryDocument
): readonly VersionFieldChange[] | undefined => {
  if (!previous) {
    return undefined;
  }

  const patch = computeChanges(current.object.snapshot, previous.object.snapshot)?.summary;
  if (!patch) {
    return undefined;
  }

  const maskedPaths = new Set([
    ...current.object.fields.hashed,
    ...current.object.fields.redacted,
    ...previous.object.fields.hashed,
    ...previous.object.fields.redacted,
  ]);
  const output: VersionFieldChange[] = [];
  collectFieldChanges({
    patch,
    current: current.object.snapshot,
    previous: previous.object.snapshot,
    maskedPaths,
    prefix: '',
    output,
  });
  return output.length > 0 ? output : undefined;
};

export const createAlertingInsightsProvider = ({
  getRulesClient,
  getInternalEsClient,
}: AlertingInsightsProviderDeps): InsightsProvider => ({
  id: ALERTING_V2_INSIGHTS_PROVIDER_ID,
  label: i18n.translate('xpack.alertingV2.changeHistoryInsights.providerLabel', {
    defaultMessage: 'Alerting rules',
  }),
  changeHistoryScope: {
    module: RULE_CHANGES_HISTORY_MODULE,
    dataset: RULE_CHANGES_HISTORY_DATASET,
    objectType: RULE_CHANGES_HISTORY_OBJECT_TYPE,
  },
  requiredPrivileges: [
    ALERTING_V2_API_PRIVILEGES.rules.read,
    ALERTING_V2_API_PRIVILEGES.alerts.read,
  ],
  metrics: [
    {
      id: 'breached_events',
      label: i18n.translate('xpack.alertingV2.changeHistoryInsights.breachedEventsLabel', {
        defaultMessage: 'Breached events',
      }),
      format: 'number',
      computePerDayRate: true,
      lowerIsBetter: true,
      minSampleCount: MIN_ALERT_METRIC_SAMPLE_COUNT,
    },
    {
      id: 'unique_alerts',
      label: i18n.translate('xpack.alertingV2.changeHistoryInsights.uniqueAlertsLabel', {
        defaultMessage: 'Unique alerts',
      }),
      format: 'number',
      computePerDayRate: true,
      lowerIsBetter: true,
      minSampleCount: MIN_ALERT_METRIC_SAMPLE_COUNT,
    },
    {
      id: 'recovered_events',
      label: i18n.translate('xpack.alertingV2.changeHistoryInsights.recoveredEventsLabel', {
        defaultMessage: 'Recovered events',
      }),
      format: 'number',
      computePerDayRate: true,
      minSampleCount: MIN_ALERT_METRIC_SAMPLE_COUNT,
    },
  ],

  async authorize({ request }, ruleId) {
    const rule = await getRulesClient(request).getRule({ id: ruleId });
    return { title: rule.metadata.name };
  },

  summarizeChange,

  describeChanges,

  isInactiveVersion: (document) => document.object.snapshot.enabled === false,

  async getMetrics({ spaceId }, { objectId, windows }): Promise<RawVersionMetrics> {
    if (windows.length === 0) {
      return {};
    }

    const response = await getInternalEsClient().search<unknown, WindowAggregations>({
      index: ALERT_EVENTS_DATA_STREAM,
      ignore_unavailable: true,
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [{ term: { space_id: spaceId } }, { term: { 'rule.id': objectId } }],
        },
      },
      aggs: {
        windows: {
          date_range: {
            field: '@timestamp',
            keyed: true,
            ranges: windows.map(({ versionId, from, to }) => ({
              key: versionId,
              from,
              to,
            })),
          },
          aggs: {
            breached: { filter: { term: { status: 'breached' } } },
            recovered: { filter: { term: { status: 'recovered' } } },
            unique_alerts: { cardinality: { field: 'alert.id' } },
          },
        },
      },
    });

    const buckets = response.aggregations?.windows.buckets ?? {};
    return Object.fromEntries(
      windows.map(({ versionId }) => {
        const bucket = buckets[versionId];
        return [
          versionId,
          {
            breached_events: bucket?.breached.doc_count ?? null,
            unique_alerts: bucket?.unique_alerts.value ?? null,
            recovered_events: bucket?.recovered.doc_count ?? null,
          },
        ];
      })
    );
  },
});
