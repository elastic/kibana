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
        // Model lifecycle changes are for admins who manage inference endpoints. This is the
        // API privilege behind `ApiPrivileges.manage('searchInferenceEndpoints')`.
        visible_with_privilege: 'manage_searchInferenceEndpoints',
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
  cases: {
    pretty_name: i18n.translate('xpack.notificationCenter.namespaces.cases.prettyName', {
      defaultMessage: 'Cases',
    }),
    icon: 'casesApp',
    types: {
      assignment: {
        display_name: i18n.translate(
          'xpack.notificationCenter.namespaces.cases.assignment.displayName',
          { defaultMessage: 'Case assignment' }
        ),
        description: i18n.translate(
          'xpack.notificationCenter.namespaces.cases.assignment.description',
          { defaultMessage: 'You are added as an assignee to a case.' }
        ),
        kind: 'timeseries',
      },
      unassignment: {
        display_name: i18n.translate(
          'xpack.notificationCenter.namespaces.cases.unassignment.displayName',
          { defaultMessage: 'Case unassignment' }
        ),
        description: i18n.translate(
          'xpack.notificationCenter.namespaces.cases.unassignment.description',
          { defaultMessage: 'You are removed as an assignee from a case.' }
        ),
        kind: 'timeseries',
      },
      mention: {
        display_name: i18n.translate(
          'xpack.notificationCenter.namespaces.cases.mention.displayName',
          {
            defaultMessage: 'Case mention',
          }
        ),
        description: i18n.translate(
          'xpack.notificationCenter.namespaces.cases.mention.description',
          {
            defaultMessage: 'You are mentioned in a case.',
          }
        ),
        kind: 'timeseries',
      },
    },
  },
  alerts: {
    pretty_name: i18n.translate('xpack.notificationCenter.namespaces.alerts.prettyName', {
      defaultMessage: 'Alerts',
    }),
    icon: 'alert',
    types: {},
  },
  reporting: {
    pretty_name: i18n.translate('xpack.notificationCenter.namespaces.reporting.prettyName', {
      defaultMessage: 'Reporting',
    }),
    icon: 'reportingApp',
    types: {},
  },
  cloud: {
    pretty_name: i18n.translate('xpack.notificationCenter.namespaces.cloud.prettyName', {
      defaultMessage: 'Cloud',
    }),
    icon: 'cloud',
    types: {},
  },
} as const satisfies Record<string, NotificationNamespaceDefinition>;
