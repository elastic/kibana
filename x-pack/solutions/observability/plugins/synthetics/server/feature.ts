/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_APP_CATEGORIES } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import type {
  SubFeaturePrivilegeGroupConfig,
  SubFeaturePrivilegeGroupType,
} from '@kbn/features-plugin/common';
import { SYNTHETICS_ALERTING_FEATURES } from '@kbn/rule-data-utils';
import {
  legacyPrivateLocationsSavedObjectName,
  privateLocationSavedObjectName,
} from '../common/saved_objects/private_locations';
import {
  legacySyntheticsMonitorTypeSingle,
  syntheticsMonitorSavedObjectType,
  syntheticsParamType,
  syntheticsSecretConnectionType,
} from '../common/types/saved_objects';

import { PLUGIN } from '../common/constants/plugin';
import {
  syntheticsSettingsObjectType,
  uptimeSettingsObjectType,
} from './saved_objects/synthetics_settings';
import { syntheticsApiKeyObjectType } from './saved_objects/service_api_key';

export const PRIVATE_LOCATION_WRITE_API = 'private-location-write';
export const SECRET_CONNECTION_WRITE_API = 'secret-connection-write';
export const MONITOR_RUN_MANUALLY_API = 'monitor-run-manually';
export const WRITE_SYNTHETICS_DEFAULT_RULES_API = 'write_synthetics_default_rules';
export const MANAGE_MONITOR_POLICY_API = 'manage-monitor-policy';

const alertingFeatures = SYNTHETICS_ALERTING_FEATURES;

const canRunTestManuallyPrivilege: SubFeaturePrivilegeGroupConfig = {
  groupType: 'independent' as SubFeaturePrivilegeGroupType,
  privileges: [
    {
      id: 'can_run_test_manually',
      name: i18n.translate('xpack.synthetics.features.canRunTestManually', {
        defaultMessage: 'Can run tests manually',
      }),
      // Included in `all` so the role editor reflects what base `all` already allows.
      // The run-test route accepts EITHER `uptime-write` OR this `monitor-run-manually`
      // privilege, which lets an admin grant manual test runs to an otherwise read-only
      // role without granting write access.
      includeIn: 'all',
      api: [MONITOR_RUN_MANUALLY_API],
      savedObject: {
        all: [],
        read: [],
      },
      ui: ['canRunTestManually'],
    },
  ],
};

const elasticManagedLocationsEnabledPrivilege: SubFeaturePrivilegeGroupConfig = {
  groupType: 'independent' as SubFeaturePrivilegeGroupType,
  privileges: [
    {
      id: 'elastic_managed_locations_enabled',
      name: i18n.translate('xpack.synthetics.features.elasticManagedLocations.label', {
        defaultMessage: 'Enabled',
      }),
      includeIn: 'all',
      savedObject: {
        all: [],
        read: [],
      },
      ui: ['elasticManagedLocationsEnabled'],
    },
  ],
};

const canManagePrivateLocationsPrivilege: SubFeaturePrivilegeGroupConfig = {
  groupType: 'independent' as SubFeaturePrivilegeGroupType,
  privileges: [
    {
      id: 'can_manage_private_locations',
      name: i18n.translate('xpack.synthetics.features.canManagePrivateLocations', {
        defaultMessage: 'Can manage',
      }),
      includeIn: 'all',
      api: [PRIVATE_LOCATION_WRITE_API],
      savedObject: {
        all: [privateLocationSavedObjectName, legacyPrivateLocationsSavedObjectName],
        read: [],
      },
      ui: ['canManagePrivateLocations'],
    },
  ],
};

const canManageSecretConnectionsPrivilege: SubFeaturePrivilegeGroupConfig = {
  groupType: 'independent' as SubFeaturePrivilegeGroupType,
  privileges: [
    {
      id: 'can_manage_secret_connections',
      name: i18n.translate('xpack.synthetics.features.canManageSecretConnections', {
        defaultMessage: 'Can manage',
      }),
      includeIn: 'all',
      api: [SECRET_CONNECTION_WRITE_API],
      savedObject: {
        all: [syntheticsSecretConnectionType],
        read: [],
      },
      ui: ['canManageSecretConnections'],
    },
  ],
};

const canReadParamsPrivilege: SubFeaturePrivilegeGroupConfig = {
  groupType: 'independent',
  privileges: [
    {
      id: 'can_read_param_values',
      name: i18n.translate('xpack.synthetics.features.canReadParams.label', {
        defaultMessage: 'Can read global parameter values',
      }),
      includeIn: 'none', // This ensures it is not granted by default
      savedObject: {
        all: [],
        read: [],
      },
      ui: ['canReadParamValues'],
      /* Field level access is enforced for the VALUE of the param.
       * The api is still accessible for SO operations to users without this privilege */
      api: [],
    },
  ],
};

const canManageRulesPrivilege: SubFeaturePrivilegeGroupConfig = {
  groupType: 'independent',
  privileges: [
    {
      id: 'can_manage_rules',
      name: i18n.translate('xpack.synthetics.features.canManageRules.label', {
        defaultMessage: 'Can manage rules',
      }),
      // Included in `all` so the role editor reflects what base `all` already allows.
      // Default-alerting write routes accept EITHER `uptime-write` OR this
      // `write_synthetics_default_rules` privilege. Alerting grants match base `all`
      // so a read-only role can create, update, delete, enable, run, and backfill
      // Synthetics/Uptime rules without monitor, settings, parameter, or
      // private-location writes.
      includeIn: 'all',
      api: [WRITE_SYNTHETICS_DEFAULT_RULES_API],
      savedObject: {
        all: [],
        read: [],
      },
      alerting: {
        rule: {
          all: alertingFeatures,
          enable: alertingFeatures,
          manual_run: alertingFeatures,
          manage_rule_settings: alertingFeatures,
        },
      },
      ui: ['canManageRules'],
    },
  ],
};

const canManageMonitorPolicyPrivilege: SubFeaturePrivilegeGroupConfig = {
  groupType: 'independent',
  privileges: [
    {
      id: 'can_manage_monitor_policy',
      name: i18n.translate('xpack.synthetics.features.canManageMonitorPolicy.label', {
        defaultMessage: 'Manage monitor policy',
      }),
      // `includeIn: 'none'` — never granted implicitly, not even to base `all`.
      // Base `all` (monitor writers) can create monitors but must NOT be able to
      // widen the creation policy that constrains them (allowed monitor types
      // today; e.g. allowed locations in future). Only a role that explicitly adds
      // this privilege can edit the policy via the dedicated route.
      includeIn: 'none',
      api: [MANAGE_MONITOR_POLICY_API],
      savedObject: {
        all: [],
        read: [],
      },
      ui: ['canManageMonitorPolicy'],
    },
  ],
};

export const syntheticsFeature = {
  id: PLUGIN.ID,
  name: PLUGIN.NAME,
  order: 1000,
  category: DEFAULT_APP_CATEGORIES.observability,
  app: ['uptime', 'kibana', 'synthetics'],
  catalogue: ['uptime'],
  management: {
    insightsAndAlerting: ['triggersActionsRules', 'triggersActionsAlerts'],
  },
  alerting: alertingFeatures,
  privileges: {
    all: {
      app: ['uptime', 'kibana', 'synthetics'],
      catalogue: ['uptime'],
      api: ['uptime-read', 'uptime-write', 'lists-all', 'rac', 'bulkGetUserProfiles'],
      savedObject: {
        all: [
          syntheticsSettingsObjectType,
          legacySyntheticsMonitorTypeSingle,
          syntheticsMonitorSavedObjectType,
          syntheticsApiKeyObjectType,
          syntheticsParamType,

          // uptime settings object is also registered here since feature is shared between synthetics and uptime
          uptimeSettingsObjectType,
        ],
        read: [
          privateLocationSavedObjectName,
          legacyPrivateLocationsSavedObjectName,
          syntheticsSecretConnectionType,
        ],
      },
      alerting: {
        rule: {
          all: alertingFeatures,
          enable: alertingFeatures,
          manual_run: alertingFeatures,
          manage_rule_settings: alertingFeatures,
        },
        alert: {
          all: alertingFeatures,
        },
      },
      management: {
        insightsAndAlerting: ['triggersActionsRules', 'triggersActionsAlerts'],
      },
      ui: ['save', 'configureSettings', 'show', 'alerting:save'],
    },
    read: {
      app: ['uptime', 'kibana', 'synthetics'],
      catalogue: ['uptime'],
      api: ['uptime-read', 'lists-read', 'rac', 'bulkGetUserProfiles'],
      savedObject: {
        all: [],
        read: [
          syntheticsParamType,
          syntheticsSecretConnectionType,
          syntheticsSettingsObjectType,
          syntheticsMonitorSavedObjectType,
          legacySyntheticsMonitorTypeSingle,
          syntheticsApiKeyObjectType,
          privateLocationSavedObjectName,
          legacyPrivateLocationsSavedObjectName,
          // uptime settings object is also registered here since feature is shared between synthetics and uptime
          uptimeSettingsObjectType,
        ],
      },
      alerting: {
        rule: {
          read: alertingFeatures,
        },
        alert: {
          read: alertingFeatures,
        },
      },
      management: {
        insightsAndAlerting: ['triggersActionsRules', 'triggersActionsAlerts'],
      },
      ui: ['show', 'alerting:save'],
    },
  },
  subFeatures: [
    {
      name: i18n.translate('xpack.synthetics.features.app.runTest', {
        defaultMessage: 'Run tests manually',
      }),
      description: i18n.translate('xpack.synthetics.features.app.runTest.description', {
        defaultMessage:
          'This feature allows a read-only user to trigger manual test runs of existing monitors, without granting the ability to create, edit, or delete monitors. Users with the All privilege can always run tests manually, even if this is unchecked.',
      }),
      privilegeGroups: [canRunTestManuallyPrivilege],
    },
    {
      name: i18n.translate('xpack.synthetics.features.app.elastic', {
        defaultMessage: 'Elastic managed locations',
      }),
      description: i18n.translate('xpack.synthetics.features.app.elasticDescription', {
        defaultMessage:
          'This feature enables users to create monitors that execute tests from Elastic managed infrastructure around the globe. There is an additional charge to use Elastic Managed testing locations. See the Elastic Cloud Pricing https://www.elastic.co/pricing page for current prices.',
      }),
      privilegeGroups: [elasticManagedLocationsEnabledPrivilege],
    },
    {
      name: i18n.translate('xpack.synthetics.features.app.private', {
        defaultMessage: 'Private locations',
      }),
      description: i18n.translate('xpack.synthetics.features.app.private,description', {
        defaultMessage:
          'This feature allows you to manage your private locations, for example adding, or deleting them.',
      }),
      privilegeGroups: [canManagePrivateLocationsPrivilege],
    },
    {
      name: i18n.translate('xpack.synthetics.features.app.secretConnections', {
        defaultMessage: 'Secret provider connections',
      }),
      description: i18n.translate('xpack.synthetics.features.app.secretConnections.description', {
        defaultMessage:
          'This feature allows you to manage connections to external secret managers, such as HashiCorp Vault, used to resolve secret references in monitors and global parameters.',
      }),
      privilegeGroups: [canManageSecretConnectionsPrivilege],
    },
    {
      name: i18n.translate('xpack.synthetics.features.app.params', {
        defaultMessage: 'Global Parameters',
      }),
      description: i18n.translate('xpack.synthetics.features.app.params.description', {
        defaultMessage: 'This feature allows you to read global parameters values',
      }),
      privilegeGroups: [canReadParamsPrivilege],
    },
    {
      name: i18n.translate('xpack.synthetics.features.app.rules', {
        defaultMessage: 'Alert rules',
      }),
      description: i18n.translate('xpack.synthetics.features.app.rules.description', {
        defaultMessage:
          'Create, update, delete, enable, disable, run, and backfill Synthetics and Uptime alert rules, including the default status and TLS rules. This does not grant permission to create or edit monitors. Users with the All privilege can always manage rules, even if this is unchecked.',
      }),
      privilegeGroups: [canManageRulesPrivilege],
    },
    {
      name: i18n.translate('xpack.synthetics.features.app.monitorPolicy', {
        defaultMessage: 'Monitor policy',
      }),
      description: i18n.translate('xpack.synthetics.features.app.monitorPolicy.description', {
        defaultMessage:
          'Configure the monitor policy for a space, such as which monitor types (e.g. HTTP, TCP, ICMP, browser) may be created and how often they may run. This does not grant permission to create or edit monitors.',
      }),
      privilegeGroups: [canManageMonitorPolicyPrivilege],
    },
  ],
};
