/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { AlertConsumers, DEPRECATED_ALERTING_CONSUMERS } from '@kbn/rule-data-utils';
import { ALERTING_FEATURE_ID } from '@kbn/alerting-plugin/common';

import { ML_ALERT_TYPES } from './alerts';

// TODO: Move to a shared constant package.
const PLUGIN_ID = 'ml';

import {
  ML_JOB_SAVED_OBJECT_TYPE,
  ML_MODULE_SAVED_OBJECT_TYPE,
  ML_TRAINED_MODEL_SAVED_OBJECT_TYPE,
} from './saved_objects';

export const apmUserMlCapabilities = {
  canGetJobs: false,
};

export const featureMlCapabilities = {
  isADEnabled: true,
  isDFAEnabled: true,
  isNLPEnabled: true,
};

export const userMlCapabilities = {
  // Anomaly Detection
  canGetJobs: false,
  canGetDatafeeds: false,
  // Calendars
  canGetCalendars: false,
  // File Data Visualizer
  canFindFileStructure: false,
  // Data Frame Analytics
  canGetDataFrameAnalytics: false,
  // Annotations
  canGetAnnotations: false,
  canCreateAnnotation: false,
  canDeleteAnnotation: false,
  // Alerts
  canUseMlAlerts: false,
  // Trained models
  canGetTrainedModels: false,
  canGetFieldInfo: false,
  canGetMlInfo: false,
  // AIOps
  canUseAiops: false,
};

export const adminMlCapabilities = {
  // Anomaly Detection
  canCreateJob: false,
  canDeleteJob: false,
  canOpenJob: false,
  canCloseJob: false,
  canResetJob: false,
  canUpdateJob: false,
  canForecastJob: false,
  canDeleteForecast: false,
  canCreateDatafeed: false,
  canDeleteDatafeed: false,
  canStartStopDatafeed: false,
  canUpdateDatafeed: false,
  canPreviewDatafeed: false,
  // Filters
  canGetFilters: false,
  // Calendars
  canCreateCalendar: false,
  canDeleteCalendar: false,
  // Filters
  canCreateFilter: false,
  canDeleteFilter: false,
  // Data Frame Analytics
  canCreateDataFrameAnalytics: false,
  canDeleteDataFrameAnalytics: false,
  canStartStopDataFrameAnalytics: false,
  // Alerts
  canCreateMlAlerts: false,
  canUseMlAlerts: false,
  // Model management
  canViewMlNodes: false,
  // Trained models
  canCreateTrainedModels: false,
  canDeleteTrainedModels: false,
  canStartStopTrainedModels: false,
  canTestTrainedModels: false,
  // Inference models
  canCreateInferenceEndpoint: false,
};

// Granted by the "Kibana saved objects" sub-feature, rather than by the main ML privileges.
export const kibanaSavedObjectsMlCapabilities = {
  canManageKibanaSavedObjects: false,
};

export type FeatureMlCapabilities = typeof featureMlCapabilities;
export type UserMlCapabilities = typeof userMlCapabilities;
export type AdminMlCapabilities = typeof adminMlCapabilities;
export type KibanaSavedObjectsMlCapabilities = typeof kibanaSavedObjectsMlCapabilities;
export type MlCapabilities = FeatureMlCapabilities &
  UserMlCapabilities &
  AdminMlCapabilities &
  KibanaSavedObjectsMlCapabilities;
export type MlCapabilitiesKey = keyof MlCapabilities;

export const basicLicenseMlCapabilities: MlCapabilitiesKey[] = [
  'canFindFileStructure',
  'canGetFieldInfo',
  'canGetMlInfo',
];

export function getDefaultMlCapabilities(): MlCapabilities {
  return {
    ...featureMlCapabilities,
    ...userMlCapabilities,
    ...adminMlCapabilities,
    ...kibanaSavedObjectsMlCapabilities,
  };
}

export const alertingFeatures = Object.values(ML_ALERT_TYPES).map((ruleTypeId) => ({
  ruleTypeId,
  consumers: [
    PLUGIN_ID,
    ALERTING_FEATURE_ID,
    ...DEPRECATED_ALERTING_CONSUMERS,
    AlertConsumers.STACK_ALERTS,
  ],
}));

export function getPluginPrivileges() {
  const apmUserMlCapabilitiesKeys = Object.keys(apmUserMlCapabilities);
  const userMlCapabilitiesKeys = Object.keys(userMlCapabilities);
  const featureMlCapabilitiesKeys = Object.keys(featureMlCapabilities);
  const adminMlCapabilitiesKeys = Object.keys(adminMlCapabilities);
  const allMlCapabilitiesKeys = [
    ...featureMlCapabilitiesKeys,
    ...adminMlCapabilitiesKeys,
    ...userMlCapabilitiesKeys,
  ];

  // Kibana saved object types ML reads, and writes only when the "Kibana saved objects" sub-feature is granted.
  const kibanaSavedObjects = ['index-pattern', 'dashboard', 'search', 'visualization'];
  const mlSavedObjects = [
    ML_JOB_SAVED_OBJECT_TYPE,
    ML_MODULE_SAVED_OBJECT_TYPE,
    ML_TRAINED_MODEL_SAVED_OBJECT_TYPE,
  ];
  const savedObjects = [...kibanaSavedObjects, ...mlSavedObjects];
  const privilege = {
    app: [PLUGIN_ID, 'kibana'],
    excludeFromBasePrivileges: false,
    management: {
      insightsAndAlerting: ['jobsListLink', 'triggersActionsRules', 'triggersActionsAlerts'],
    },
    catalogue: [PLUGIN_ID],
  };

  const admin = {
    ...privilege,
    api: [
      'fileUpload:analyzeFile',
      'bulkGetUserProfiles',
      ...allMlCapabilitiesKeys.map((k) => `ml:${k}`),
    ],
    catalogue: [PLUGIN_ID, `${PLUGIN_ID}_file_data_visualizer`],
    ui: allMlCapabilitiesKeys,
    savedObject: {
      // ml-module objects are only installed by Fleet, so they must not be writable by ML users
      all: mlSavedObjects.filter((type) => type !== ML_MODULE_SAVED_OBJECT_TYPE),
      read: savedObjects,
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
  };

  const manageKibanaSavedObjects = {
    savedObject: {
      all: kibanaSavedObjects,
      read: kibanaSavedObjects,
    },
    ui: Object.keys(kibanaSavedObjectsMlCapabilities),
  };

  return {
    admin,
    // Reserved privileges don't include sub-features, so ml_admin keeps write access to Kibana saved objects.
    reservedAdmin: {
      ...admin,
      savedObject: {
        all: [...admin.savedObject.all, ...manageKibanaSavedObjects.savedObject.all],
        read: admin.savedObject.read,
      },
      ui: [...admin.ui, ...manageKibanaSavedObjects.ui],
    },
    manageKibanaSavedObjects,
    user: {
      ...privilege,
      api: [
        'fileUpload:analyzeFile',
        'bulkGetUserProfiles',
        ...[...featureMlCapabilitiesKeys, ...userMlCapabilitiesKeys].map((k) => `ml:${k}`),
      ],
      catalogue: [PLUGIN_ID],
      management: { insightsAndAlerting: ['triggersActionsRules', 'triggersActionsAlerts'] },
      ui: [...featureMlCapabilitiesKeys, ...userMlCapabilitiesKeys],
      savedObject: {
        all: [],
        read: savedObjects,
      },
      alerting: {
        rule: {
          read: alertingFeatures,
        },
        alert: {
          read: alertingFeatures,
        },
      },
    },
    apmUser: {
      excludeFromBasePrivileges: true,
      app: [],
      catalogue: [],
      savedObject: {
        all: [],
        read: [ML_JOB_SAVED_OBJECT_TYPE],
      },
      api: apmUserMlCapabilitiesKeys.map((k) => `ml:${k}`),
      ui: apmUserMlCapabilitiesKeys,
    },
  };
}

export interface MlCapabilitiesResponse {
  capabilities: MlCapabilities;
  upgradeInProgress: boolean;
  isPlatinumOrTrialLicense: boolean;
  mlFeatureEnabledInSpace: boolean;
}

export type ResolveMlCapabilities = (request: KibanaRequest) => Promise<MlCapabilities | null>;

interface FeatureCapabilities {
  ad: MlCapabilitiesKey[];
  dfa: MlCapabilitiesKey[];
  nlp: MlCapabilitiesKey[];
}

export const featureCapabilities: FeatureCapabilities = {
  ad: [
    'canGetJobs',
    'canGetDatafeeds',
    'canGetCalendars',
    'canGetAnnotations',
    'canCreateAnnotation',
    'canDeleteAnnotation',
    'canCreateJob',
    'canDeleteJob',
    'canOpenJob',
    'canCloseJob',
    'canResetJob',
    'canUpdateJob',
    'canForecastJob',
    'canDeleteForecast',
    'canCreateDatafeed',
    'canDeleteDatafeed',
    'canStartStopDatafeed',
    'canUpdateDatafeed',
    'canPreviewDatafeed',
    'canGetFilters',
    'canCreateCalendar',
    'canDeleteCalendar',
    'canCreateFilter',
    'canDeleteFilter',
  ],
  dfa: [
    'canGetDataFrameAnalytics',
    'canCreateDataFrameAnalytics',
    'canDeleteDataFrameAnalytics',
    'canStartStopDataFrameAnalytics',
  ],
  nlp: [
    'canGetTrainedModels',
    'canTestTrainedModels',
    'canCreateTrainedModels',
    'canDeleteTrainedModels',
    'canStartStopTrainedModels',
    'canCreateInferenceEndpoint',
  ],
};
