/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { NotificationNamespaceDefinition } from './notification_registry_types';

/**
 * Applications allowed to produce notifications. A producer can submit only a
 * `(namespace, type)` pair declared here. Namespaces are product areas we own,
 * not Kibana space ids. A namespace with no types yet accepts no submissions
 * until a type is added under it.
 *
 * Each namespace carries the icon and pretty name the UI shows for that application.
 */
export const NOTIFICATION_REGISTRY = {
  inference: {
    pretty_name: i18n.translate('xpack.notificationCenter.namespaces.inference.prettyName', {
      defaultMessage: 'Inference',
    }),
    icon: 'machineLearningApp',
    types: {
      modelStatus: {
        display_name: i18n.translate(
          'xpack.notificationCenter.namespaces.inference.modelStatus.displayName',
          { defaultMessage: 'Model lifecycle' }
        ),
        description: i18n.translate(
          'xpack.notificationCenter.namespaces.inference.modelStatus.description',
          {
            defaultMessage:
              'A model becomes end-of-life, deprecated, preview, or generally available.',
          }
        ),
        feature_flag: 'notificationCenter.types.inference.modelStatus',
        kind: 'state',
      },
    },
  },
  agents: {
    pretty_name: i18n.translate('xpack.notificationCenter.namespaces.agents.prettyName', {
      defaultMessage: 'Agents',
    }),
    icon: 'productAgent',
    types: {},
  },
  workflows: {
    pretty_name: i18n.translate('xpack.notificationCenter.namespaces.workflows.prettyName', {
      defaultMessage: 'Workflows',
    }),
    icon: 'workflow',
    types: {},
  },
  alerts: {
    pretty_name: i18n.translate('xpack.notificationCenter.namespaces.alerts.prettyName', {
      defaultMessage: 'Alerts',
    }),
    icon: 'bell',
    types: {},
  },
} as const satisfies Record<string, NotificationNamespaceDefinition>;
