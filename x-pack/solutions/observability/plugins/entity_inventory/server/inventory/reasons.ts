/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const noReadableIndexReason = (indexPattern: string): string =>
  i18n.translate('xpack.entityInventory.reasons.noReadableIndex', {
    defaultMessage: 'no readable index behind "{indexPattern}" maps @timestamp',
    values: { indexPattern },
  });

export const noIdentityCompositionReason = (indexPattern: string, wanted: string): string =>
  i18n.translate('xpack.entityInventory.reasons.noIdentityComposition', {
    defaultMessage:
      'no index behind "{indexPattern}" maps every field of an identity composition ({wanted})',
    values: { indexPattern, wanted },
  });

export const partialValuesReason = (): string =>
  i18n.translate('xpack.entityInventory.reasons.partialValues', {
    defaultMessage:
      'partial result: some shards or clusters did not answer, so values may be missing',
  });

export const partialAlertCountsReason = (): string =>
  i18n.translate('xpack.entityInventory.reasons.partialAlertCounts', {
    defaultMessage:
      'partial result: some shards or clusters did not answer, so alert counts may be missing',
  });

export const uncountedAlertsReason = (): string =>
  i18n.translate('xpack.entityInventory.reasons.uncountedAlerts', {
    defaultMessage: 'some of the active alerts could not be counted',
  });

export const alertCountLimitReason = (limit: number): string =>
  i18n.translate('xpack.entityInventory.reasons.alertCountLimit', {
    defaultMessage:
      'alert counts reached the {limit} entity limit, so entities with fewer alerts may show no count',
    values: { limit },
  });

export const ruleLimitReason = (total: number, limit: number): string =>
  i18n.translate('xpack.entityInventory.reasons.ruleLimit', {
    defaultMessage:
      'the space has {total} alerting v2 rules, more than the {limit} an alert count can be limited to, so alerting v2 alerts were not counted',
    values: { total, limit },
  });
