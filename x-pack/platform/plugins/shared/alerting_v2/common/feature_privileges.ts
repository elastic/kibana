/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  FeatureKibanaPrivileges,
  SubFeatureConfig,
  SubFeaturePrivilegeConfig,
} from '@kbn/features-plugin/common';
import {
  ALERTING_V2_ACTION_POLICIES_APP_ID,
  ALERTING_V2_EPISODES_APP_ID,
  ALERTING_V2_EXECUTION_HISTORY_APP_ID,
  ALERTING_V2_RULE_LIBRARY_APP_ID,
  ALERTING_V2_RULES_APP_ID,
} from '@kbn/alerting-v2-constants';
import { ACTION_POLICY_KI_TYPE, RULE_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import {
  ACTION_POLICY_SAVED_OBJECT_TYPE,
  EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
  RULE_SAVED_OBJECT_TYPE,
  RULE_TEMPLATE_SAVED_OBJECT_TYPE,
} from './saved_object_types';

type ValueOf<T> = T[keyof T];
type NestedValueOf<T extends Record<string, Record<string, string>>> = ValueOf<{
  [K in keyof T]: ValueOf<T[K]>;
}>;

export const ALERTING_V2_API_PRIVILEGES = {
  rules: {
    read: 'read_alerting-v2-rules',
    write: 'manage_alerting-v2-rules',
  },
  alerts: {
    read: 'read_alerting-v2-alerts',
    write: 'manage_alerting-v2-alerts',
  },
  actionPolicies: {
    read: 'read_alerting-v2-action-policies',
    write: 'manage_alerting-v2-action-policies',
  },
  executionHistory: {
    read: 'read_alerting-v2-execution-history',
  },
  alertDeletion: {
    read: 'read_alerting-v2-alert-deletion',
    write: 'manage_alerting-v2-alert-deletion',
  },
} as const;

/** API tags owned by other plugins that alerting_v2 features grant. */
export const PLATFORM_API_PRIVILEGES = {
  bulkGetUserProfiles: 'bulkGetUserProfiles',
} as const;

/**
 * Top-level UI capability keys per feature. Each feature owns its own
 * `all` / `read` capability strings. Granted entries surface at runtime as
 * `capabilities[featureId][capabilityKey]`. Extend per-feature when a feature
 * needs additional top-level UI flags beyond the primary read/write split.
 */
export const ALERTING_V2_UI_CAPABILITIES = {
  rules: {
    all: 'all',
    read: 'read',
  },
  alerts: {
    all: 'all',
    read: 'read',
  },
  actionPolicies: {
    all: 'all',
    read: 'read',
  },
  executionHistory: {
    all: 'all',
    read: 'read',
  },
} as const;

/**
 * Sub-feature-only UI capability keys per feature. Add new sub-feature UI
 * capabilities here (e.g. `alerts: { assignAlert: 'assignAlert' }`) so the
 * sub-feature privilege schema stays type-checked against the catalog.
 */
export const ALERTING_V2_SUB_FEATURE_UI_CAPABILITIES = {
  rules: {},
  alerts: {},
  actionPolicies: {},
  executionHistory: {},
} as const satisfies Record<string, Record<string, string>>;

type AlertingV2ApiPrivilege = NestedValueOf<typeof ALERTING_V2_API_PRIVILEGES>;
type PlatformApiPrivilege = ValueOf<typeof PLATFORM_API_PRIVILEGES>;
type AlertingV2TopLevelUICapability = NestedValueOf<typeof ALERTING_V2_UI_CAPABILITIES>;
type AlertingV2SubFeatureUICapability = NestedValueOf<
  typeof ALERTING_V2_SUB_FEATURE_UI_CAPABILITIES
>;
type AlertingV2UICapability = AlertingV2TopLevelUICapability | AlertingV2SubFeatureUICapability;

type AlertingV2FeaturePrivilege = Pick<
  FeatureKibanaPrivileges,
  'api' | 'ui' | 'savedObject' | 'alerts' | 'aiIndex'
> & {
  readonly api: ReadonlyArray<AlertingV2ApiPrivilege | PlatformApiPrivilege>;
  readonly ui: readonly AlertingV2TopLevelUICapability[];
  readonly savedObject: {
    readonly all: readonly string[];
    readonly read: readonly string[];
  };
};

type AlertingV2SubFeaturePrivilege = Omit<
  SubFeaturePrivilegeConfig,
  'api' | 'ui' | 'savedObject'
> & {
  readonly api: readonly AlertingV2ApiPrivilege[];
  readonly ui: readonly AlertingV2UICapability[];
  readonly savedObject: {
    readonly all: readonly string[];
    readonly read: readonly string[];
  };
};

type AlertingV2SubFeature = Omit<SubFeatureConfig, 'privilegeGroups'> & {
  readonly privilegeGroups: ReadonlyArray<{
    readonly groupType: 'independent' | 'mutually_exclusive';
    readonly privileges: readonly AlertingV2SubFeaturePrivilege[];
  }>;
};

export interface AlertingV2FeatureDefinition {
  readonly id: string;
  readonly name: string;
  readonly managementApp: string;
  /**
   * Extra Stack Management apps this feature owns. Granted only by the `all`
   * privilege (e.g. Rules also owns the write-only Rule library page).
   * Still listed on the feature `management` block so Core does not treat
   * them as unowned/public.
   */
  readonly additionalManagementApps?: readonly string[];
  readonly privileges: {
    readonly all: AlertingV2FeaturePrivilege;
    readonly read: AlertingV2FeaturePrivilege;
  };
  readonly subFeatures: readonly AlertingV2SubFeature[];
}

export const getFeatureManagementApps = (
  feature: AlertingV2FeatureDefinition
): readonly string[] => [feature.managementApp, ...(feature.additionalManagementApps ?? [])];

export const ALERTING_V2_FEATURES = {
  rules: {
    id: 'alerting_v2_rules',
    name: 'Rules',
    managementApp: ALERTING_V2_RULES_APP_ID,
    additionalManagementApps: [ALERTING_V2_RULE_LIBRARY_APP_ID],
    privileges: {
      all: {
        aiIndex: { read: [RULE_KI_TYPE] },
        api: [
          ALERTING_V2_API_PRIVILEGES.rules.read,
          ALERTING_V2_API_PRIVILEGES.rules.write,
          PLATFORM_API_PRIVILEGES.bulkGetUserProfiles,
        ],
        ui: [ALERTING_V2_UI_CAPABILITIES.rules.all, ALERTING_V2_UI_CAPABILITIES.rules.read],
        savedObject: {
          // Templates are Fleet-installed catalog objects — grant read only so
          // rules.all cannot mutate them through the SO client.
          all: [RULE_SAVED_OBJECT_TYPE],
          read: [RULE_TEMPLATE_SAVED_OBJECT_TYPE],
        },
      },
      read: {
        aiIndex: { read: [RULE_KI_TYPE] },
        api: [ALERTING_V2_API_PRIVILEGES.rules.read, PLATFORM_API_PRIVILEGES.bulkGetUserProfiles],
        ui: [ALERTING_V2_UI_CAPABILITIES.rules.read],
        savedObject: {
          all: [],
          read: [RULE_SAVED_OBJECT_TYPE, RULE_TEMPLATE_SAVED_OBJECT_TYPE],
        },
      },
    },
    subFeatures: [] as const,
  },
  alerts: {
    id: 'alerting_v2_alerts',
    name: 'Alerts',
    managementApp: ALERTING_V2_EPISODES_APP_ID,
    privileges: {
      all: {
        alerts: { read: true },
        api: [
          ALERTING_V2_API_PRIVILEGES.alerts.read,
          ALERTING_V2_API_PRIVILEGES.alerts.write,
          PLATFORM_API_PRIVILEGES.bulkGetUserProfiles,
        ],
        ui: [ALERTING_V2_UI_CAPABILITIES.alerts.all, ALERTING_V2_UI_CAPABILITIES.alerts.read],
        savedObject: {
          // Alert imports configure how alerts are written into the system from 3rd parties, so they require alerts access.
          all: [EXTERNAL_SOURCE_SAVED_OBJECT_TYPE],
          read: [],
        },
      },
      read: {
        alerts: { read: true },
        api: [ALERTING_V2_API_PRIVILEGES.alerts.read, PLATFORM_API_PRIVILEGES.bulkGetUserProfiles],
        ui: [ALERTING_V2_UI_CAPABILITIES.alerts.read],
        savedObject: {
          all: [],
          read: [EXTERNAL_SOURCE_SAVED_OBJECT_TYPE],
        },
      },
    },
    subFeatures: [
      {
        name: 'Alert deletion',
        privilegeGroups: [
          {
            groupType: 'mutually_exclusive',
            privileges: [
              {
                id: 'alert_deletion_all',
                name: 'All',
                includeIn: 'all',
                api: [
                  ALERTING_V2_API_PRIVILEGES.alertDeletion.read,
                  ALERTING_V2_API_PRIVILEGES.alertDeletion.write,
                ],
                ui: [],
                savedObject: { all: [], read: [] },
              },
              {
                id: 'alert_deletion_read',
                name: 'Read',
                includeIn: 'read',
                api: [ALERTING_V2_API_PRIVILEGES.alertDeletion.read],
                ui: [],
                savedObject: { all: [], read: [] },
              },
            ],
          },
        ],
      },
    ] as const,
  },
  actionPolicies: {
    id: 'alerting_v2_action_policies',
    name: 'Action Policies',
    managementApp: ALERTING_V2_ACTION_POLICIES_APP_ID,
    privileges: {
      all: {
        aiIndex: { read: [ACTION_POLICY_KI_TYPE] },
        api: [
          ALERTING_V2_API_PRIVILEGES.actionPolicies.read,
          ALERTING_V2_API_PRIVILEGES.actionPolicies.write,
          PLATFORM_API_PRIVILEGES.bulkGetUserProfiles,
        ],
        ui: [
          ALERTING_V2_UI_CAPABILITIES.actionPolicies.all,
          ALERTING_V2_UI_CAPABILITIES.actionPolicies.read,
        ],
        savedObject: {
          all: [ACTION_POLICY_SAVED_OBJECT_TYPE],
          read: [],
        },
      },
      read: {
        aiIndex: { read: [ACTION_POLICY_KI_TYPE] },
        api: [
          ALERTING_V2_API_PRIVILEGES.actionPolicies.read,
          PLATFORM_API_PRIVILEGES.bulkGetUserProfiles,
        ],
        ui: [ALERTING_V2_UI_CAPABILITIES.actionPolicies.read],
        savedObject: {
          all: [],
          read: [ACTION_POLICY_SAVED_OBJECT_TYPE],
        },
      },
    },
    subFeatures: [] as const,
  },
  executionHistory: {
    id: 'alerting_v2_execution_history',
    name: 'Execution history',
    managementApp: ALERTING_V2_EXECUTION_HISTORY_APP_ID,
    privileges: {
      all: {
        api: [ALERTING_V2_API_PRIVILEGES.executionHistory.read],
        ui: [
          ALERTING_V2_UI_CAPABILITIES.executionHistory.all,
          ALERTING_V2_UI_CAPABILITIES.executionHistory.read,
        ],
        savedObject: {
          all: [],
          read: [],
        },
      },
      read: {
        api: [ALERTING_V2_API_PRIVILEGES.executionHistory.read],
        ui: [ALERTING_V2_UI_CAPABILITIES.executionHistory.read],
        savedObject: { all: [], read: [] },
      },
    },
    subFeatures: [] as const,
  },
} as const satisfies Record<string, AlertingV2FeatureDefinition>;

export type AlertingV2Feature = keyof typeof ALERTING_V2_FEATURES;

export type WritableAlertingV2Feature = {
  [K in AlertingV2Feature]: 'write' extends keyof (typeof ALERTING_V2_API_PRIVILEGES)[K]
    ? K
    : never;
}[AlertingV2Feature];

type TopLevelUiOf<F extends AlertingV2Feature> =
  | (typeof ALERTING_V2_FEATURES)[F]['privileges']['all']['ui'][number]
  | (typeof ALERTING_V2_FEATURES)[F]['privileges']['read']['ui'][number];

type SubFeatureUiOf<F extends AlertingV2Feature> =
  (typeof ALERTING_V2_FEATURES)[F]['subFeatures'][number]['privilegeGroups'][number]['privileges'][number]['ui'][number];

export type AlertingV2UICapabilityFor<F extends AlertingV2Feature> =
  | TopLevelUiOf<F>
  | SubFeatureUiOf<F>;

export const getAlertingPrivilegeDisplayName = (
  feature: AlertingV2Feature,
  level: 'read' | 'all'
): string => {
  const { name } = ALERTING_V2_FEATURES[feature];
  const levelLabel = level === 'all' ? 'All' : 'Read';
  return `${name}: ${levelLabel}`;
};
