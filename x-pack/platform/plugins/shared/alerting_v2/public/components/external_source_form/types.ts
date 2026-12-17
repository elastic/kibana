/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExternalSourceKind, ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { i18n } from '@kbn/i18n';

export interface ExternalSourceFormState {
  type: ExternalSourceType | null;
  kind: ExternalSourceKind;
  name: string;
  description: string;
}

export interface ExternalSourceFormValues extends Omit<ExternalSourceFormState, 'type'> {
  type: ExternalSourceType;
}

/** Typed as a `Record` so that adding a type to `EXTERNAL_SOURCE_TYPES` fails to compile until it is labelled. */
export const EXTERNAL_SOURCE_TYPE_LABELS: Readonly<Record<ExternalSourceType, string>> = {
  datadog: i18n.translate('xpack.alertingV2.externalSources.type.datadog', {
    defaultMessage: 'Datadog',
  }),
};

export const EXTERNAL_SOURCE_KINDS = [
  'alert',
  'signal',
] as const satisfies readonly ExternalSourceKind[];

export interface ExternalSourceKindDetails {
  label: string;
  description: string;
}

/** Typed as a `Record` so that adding a kind to the schema fails to compile until it is described. */
export const EXTERNAL_SOURCE_KIND_DETAILS: Readonly<
  Record<ExternalSourceKind, ExternalSourceKindDetails>
> = {
  alert: {
    label: i18n.translate('xpack.alertingV2.externalSources.kind.alert.label', {
      defaultMessage: 'Alerts',
    }),
    description: i18n.translate('xpack.alertingV2.externalSources.kind.alert.description', {
      defaultMessage:
        'Each incoming event creates or updates an alert that is tracked until it recovers.',
    }),
  },
  signal: {
    label: i18n.translate('xpack.alertingV2.externalSources.kind.signal.label', {
      defaultMessage: 'Signals',
    }),
    description: i18n.translate('xpack.alertingV2.externalSources.kind.signal.description', {
      defaultMessage:
        'Each incoming event is stored so you can query it. No alerts are created and no notifications are sent.',
    }),
  },
};
