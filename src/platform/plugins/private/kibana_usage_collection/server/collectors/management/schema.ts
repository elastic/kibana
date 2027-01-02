/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MakeSchemaFrom } from '@kbn/usage-collection-plugin/server';
import type { UsageStats } from './types';

export const stackManagementSchema: MakeSchemaFrom<UsageStats> = {
  'securitySolution:defaultIndex': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'securitySolution:excludedDataTiersForRuleExecution': {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: { description: 'Non-default value of setting.' },
    },
  },
  'securitySolution:includedDataStreamNamespacesForRuleExecution': {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: { description: 'Data stream namespace(s) to be included in rule execution.' },
    },
  },
  'securitySolution:maxUnassociatedNotes': {
    type: 'integer',
    _meta: { description: 'The maximum number of allowed unassociated notes' },
  },
  'securitySolution:defaultThreatIndex': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'securitySolution:alertTags': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'securitySolution:detectionsCloseReasons': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'securitySolution:excludedGapReasons': {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: { description: 'Array of excluded gap reasons.' },
    },
  },
  'securitySolution:newsFeedUrl': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'securitySolution:suppressionBehaviorOnAlertClosure': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:defaultValueReportMinutes': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:defaultValueReportRate': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:defaultValueReportTitle': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'xpackReporting:customPdfLogo': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'notifications:banner': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'xpackDashboardMode:roles': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'securitySolution:ipReputationLinks': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'banners:textContent': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'visualization:heatmap:maxBuckets': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'visualization:regionmap:showWarnings': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'visualization:tileMap:maxPrecision': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'csv:separator': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'visualization:tileMap:WMSdefaults': {
    type: 'text',
    _meta: { description: 'Non-default value of setting.' },
  },
  'timelion:target_buckets': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'timelion:max_buckets': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'timelion:es.timefield': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'timelion:min_interval': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'timelion:es.default_index': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:timeDefaults': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:defaultAnomalyScore': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:refreshIntervalDefaults': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:enableNewsFeed': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:enableAssetCriticality': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:excludeColdAndFrozenTiersInAnalyzer': {
    type: 'boolean',
    _meta: {
      description:
        'Allows users to enable/disable querying cold and frozen data tiers in analyzer.',
    },
  },
  'securitySolution:excludeColdAndFrozenTiersInPrevalence': {
    type: 'boolean',
    _meta: {
      description:
        'Allows users to enable/disable querying cold and frozen data tiers in alert prevalence.',
    },
  },
  'securitySolution:enableAssetInventory': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:enableSiemReadiness': {
    type: 'boolean',
    _meta: { description: 'Allows users to enable/disable the SIEM Readiness feature.' },
  },
  'securitySolution:defaultFieldFormatsVersion': {
    type: 'long',
    _meta: { description: 'Latest default field formats version added to the default data view.' },
  },
  'securitySolution:enableCloudConnector': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:enableAttackDiscoveryWorkflows': {
    type: 'boolean',
    _meta: { description: 'Enables Attack Discovery Workflows for this space.' },
  },
  'securitySolution:enableRuleChangesHistory': {
    type: 'boolean',
    _meta: { description: 'Allows users to enable/disable Rule Changes History.' },
  },
  'securitySolution:enableAlertZero': {
    type: 'boolean',
    _meta: { description: 'Enables AlertZero for this space.' },
  },
  'securitySolution:alertzeroHuntTechnologyGate': {
    type: 'boolean',
    _meta: {
      description:
        'Skips the Hunt Watch hunt for a report when this space has no data for its technology.',
    },
  },
  'search:includeFrozen': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'courier:maxConcurrentShardRequests': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'courier:setRequestPreference': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'courier:customRequestPreference': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'courier:ignoreFilterIfFieldNotInIndex': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'rollups:enableIndexPatterns': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'notifications:lifetime:warning': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'notifications:lifetime:banner': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'notifications:lifetime:info': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'notifications:lifetime:error': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'doc_table:highlight': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'data_views:cache_max_age': {
    type: 'long',
    _meta: {
      description:
        "Sets the 'max-age' cache header value for data view fields API requests. A value of 0 will disable caching.",
    },
  },
  'discover:searchOnPageLoad': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'doc_table:hideTimeColumn': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'discover:sampleSize': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'discover:sampleRowsPerPage': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'discover:defaultEsqlQuery': {
    type: 'keyword',
    _meta: {
      description:
        'The default ES|QL query Discover opens with in ES|QL mode. Redacted as it may contain sensitive user data.',
    },
  },
  'discover:maxDocFieldsDisplayed': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  defaultColumns: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: { description: 'Non-default value of setting.' },
    },
  },
  'context:defaultSize': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'context:tieBreakerFields': {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: { description: 'Non-default value of setting.' },
    },
  },
  'discover:sort:defaultOrder': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'context:step': { type: 'long', _meta: { description: 'Non-default value of setting.' } },
  'accessibility:disableAnimations': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'fileUpload:maxFileSize': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'ml:anomalyDetection:results:enableTimeDefaults': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'ml:anomalyDetection:results:timeDefaults': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'timepicker:timeDefaults': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'timepicker:refreshIntervalDefaults': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'timepicker:quickRanges': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'theme:version': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'theme:darkMode': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'theme:name': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'state:storeInSessionStorage': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'savedObjects:perPage': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'search:queryLanguage': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'shortDots:enable': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'sort:options': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'savedObjects:listingLimit': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'query:queryString:options': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'metrics:max_buckets': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'metrics:allowStringIndices': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'query:allowLeadingWildcards': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  metaFields: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: { description: 'Non-default value of setting.' },
    },
  },
  'indexPattern:placeholder': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'histogram:barTarget': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'histogram:maxBars': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'format:number:defaultLocale': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'format:percent:defaultPattern': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'format:number:defaultPattern': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'history:limit': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'format:defaultTypeMap': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'format:currency:defaultPattern': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  defaultIndex: {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'format:bytes:defaultPattern': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'filters:pinnedByDefault': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'filterEditor:suggestValues': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'fields:popularLimit': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  dateNanosFormat: {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  defaultRoute: {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'dateFormat:tz': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'dateFormat:scaled': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'csv:quoteValues': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'dateFormat:dow': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  dateFormat: { type: 'keyword', _meta: { description: 'Non-default value of setting.' } },
  'autocomplete:useTimeRange': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'autocomplete:valueSuggestionMethod': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'search:timeout': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'bfetch:disableCompression': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'bfetch:disable': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'visualization:visualize:legacyHeatmapChartsLibrary': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'discover:modifyColumnsOnSwitch': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:rulesTableRefresh': {
    type: 'text',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:syntheticsThrottlingEnabled': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:enableInspectEsQueries': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:maxSuggestions': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:enableComparisonByDefault': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:enableServiceGroups': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:apmEnableTableSearchBar': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:apmEnableServiceInventoryTableSearchBar': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:apmTraceLogsDefaultColumns': {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description:
          'Field names configured as default columns for the Logs tab in APM trace samples.',
      },
    },
  },
  'observability:apmAWSLambdaPriceFactor': {
    type: 'text',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:apmAWSLambdaRequestCostPerMillion': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:aiAssistantSimulatedFunctionCalling': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:aiAssistantSearchConnectorIndexPattern': {
    type: 'text',
    _meta: { description: 'Non-default value of setting.' },
  },
  'ai:anonymizationSettings': {
    type: 'text',
    _meta: { description: 'Non-default value of setting.' },
  },
  'alerting:v2:experimentalFeatures': {
    type: 'boolean',
    _meta: { description: 'Enables experimental features in Alerting v2 when true.' },
  },
  'observability:logSources': {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: { description: 'Non-default value of setting.' },
    },
  },
  'agentBuilder:navEnabled': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'agentBuilder:externalMcp': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'agentBuilder:experimentalFeatures': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'agentBuilder:bashSupport': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'agentBuilder:apiDiscovery': {
    type: 'boolean',
    _meta: {
      description:
        'Whether the agent can browse the full Elasticsearch and Kibana API surface to discover operations.',
    },
  },
  'agentBuilder:threads': {
    type: 'boolean',
    _meta: { description: 'Whether Agent Builder threads are enabled.' },
  },
  'agentBuilder:includeFrozenByDefault': {
    type: 'boolean',
    _meta: {
      description: 'Whether built-in Agent Builder tools include frozen tier data by default.',
    },
  },
  'agentBuilder:toolTimeoutEnabled': {
    type: 'boolean',
    _meta: {
      description: 'Whether Agent Builder tool calls are limited by the tool timeout.',
    },
  },
  'agentBuilder:toolTimeout': {
    type: 'integer',
    _meta: {
      description: 'Maximum seconds an Agent Builder tool call may run when the limit is on.',
    },
  },
  'agentBuilder:deductiveEnabled': {
    type: 'boolean',
    _meta: { description: 'Whether the external Deductive AI agent execution path is enabled.' },
  },
  'agentBuilder:deductiveEndpoint': {
    type: 'keyword',
    _meta: { description: 'Base URL of the external Deductive backend.' },
  },
  'agentBuilder:deductiveApiKey': {
    type: 'keyword',
    _meta: { description: 'API key for the external Deductive backend (redacted from telemetry).' },
  },
  'contextEngine:enabled': {
    type: 'boolean',
    _meta: { description: 'Whether the Context Engine is enabled.' },
  },
  'agentBuilder:tracing:enabled': {
    type: 'boolean',
    _meta: {
      description: 'Whether Agent Builder tracing is enabled.',
    },
  },
  'agentBuilder:tracing:includeLlmResponses': {
    type: 'boolean',
    _meta: {
      description: 'Whether to include LLM response content in traces.',
    },
  },
  'agentBuilder:tracing:includeRealIds': {
    type: 'boolean',
    _meta: {
      description: 'Whether to include real conversation and workflow IDs in traces.',
    },
  },
  'agentBuilder:tracing:includeRealNames': {
    type: 'boolean',
    _meta: {
      description: 'Whether to include real agent and tool names in traces.',
    },
  },
  'agentBuilder:tracing:includeSystemPrompt': {
    type: 'boolean',
    _meta: {
      description: 'Whether to include system prompts in traces.',
    },
  },
  'agentBuilder:tracing:includeToolDetails': {
    type: 'boolean',
    _meta: {
      description: 'Whether to include tool call arguments and results in traces.',
    },
  },
  'agentBuilder:tracing:includeUserData': {
    type: 'boolean',
    _meta: {
      description: 'Whether to include real user IDs and usernames in traces.',
    },
  },
  'agentBuilder:tracing:includeUserPrompts': {
    type: 'boolean',
    _meta: {
      description: 'Whether to include user prompts in traces.',
    },
  },
  'workflows:experimentalFeatures': {
    type: 'boolean',
    _meta: {
      description: 'Whether experimental features for Elastic Workflows are enabled.',
    },
  },
  'workflows:ui:enabled': {
    type: 'boolean',
    _meta: { description: 'Whether Elastic Workflows and related experiences are enabled.' },
  },
  'workflows:ui:showManagedWorkflows': {
    type: 'boolean',
    _meta: { description: 'Whether managed workflows are visible in workflow experiences.' },
  },
  'workflows:executionFlyout:aiDiagnose:enabled': {
    type: 'boolean',
    _meta: {
      description: 'Whether the Diagnose with AI action is enabled on failed-step error panels.',
    },
  },
  'banners:placement': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'banners:textColor': {
    type: 'text',
    _meta: { description: 'Non-default value of setting.' },
  },
  'banners:linkColor': {
    type: 'text',
    _meta: { description: 'Non-default value of setting.' },
  },
  'banners:backgroundColor': {
    type: 'text',
    _meta: { description: 'Non-default value of setting.' },
  },
  'labs:dashboard:deferBelowFold': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'discover:enableSolutionProfilesInClassic': {
    type: 'boolean',
    _meta: {
      description:
        'Whether Discover loads Observability and Security contextual profiles in Classic navigation.',
    },
  },
  'discover:showFieldStatistics': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'discover:showMultiFields': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  enableESQL: {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'discover:rowHeightOption': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  hideAnnouncements: {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  isDefaultIndexMigrated: {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:apmDefaultServiceEnvironment': {
    type: 'keyword',
    _meta: { description: 'Default value of the setting was changed.' },
  },
  'observability:apmProgressiveLoading': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:apmServiceGroupMaxNumberOfServices': {
    type: 'long',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:apmMaxNumberOfServices': {
    type: 'long',
    _meta: { description: 'Maximum number of services shown in the APM Services Inventory.' },
  },
  'observability:apmEnableTransactionProfiling': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:profilingShowErrorFrames': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:profilingPerVCPUWattX86': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:profilingPervCPUWattArm64': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:profilingCo2PerKWH': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:profilingDatacenterPUE': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:enableInfrastructureAssetCustomDashboards': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:enableGroupedNav': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'securitySolution:showRelatedIntegrations': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'visualization:visualize:legacyGaugeChartsLibrary': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:enableLegacyUptimeApp': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:profilingCostPervCPUPerHour': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:profilingAWSCostDiscountRate': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:profilingAzureCostDiscountRate': {
    type: 'integer',
    _meta: { description: 'Non-default value of setting.' },
  },
  'data_views:fields_excluded_data_tiers': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'devTools:enablePersistentConsole': {
    type: 'boolean',
    _meta: { description: 'Non-default value of setting.' },
  },
  'aiAssistant:preferredAIAssistantType': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'aiAssistant:preferredChatExperience': {
    type: 'keyword',
    _meta: { description: 'Non-default value of setting.' },
  },
  'observability:searchExcludedDataTiers': {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: { description: 'Non-default value of setting.' },
    },
  },
  'observability:newLogsOverview': {
    type: 'boolean',
    _meta: {
      description: 'Enable the new logs overview component.',
    },
  },
  'cases:incrementalIdDisplay:enabled': {
    type: 'boolean',
    _meta: {
      description: 'Display the incremental id of a case in the relevant pages',
    },
  },
  'cases:maxOpenCasesPerRuleRun': {
    type: 'integer',
    _meta: {
      description: 'Maximum number of cases the Cases connector can open during a single rule run.',
    },
  },
  'observability:streamsEnableContentPacks': {
    type: 'boolean',
    _meta: {
      description: 'Enable Content packs in Streams',
    },
  },
  'observability:streamsEnableWiredStreamViews': {
    type: 'boolean',
    _meta: {
      description: 'Enable ES|QL views for wired streams',
    },
  },
  'observability:streamsEnableCanvas': {
    type: 'boolean',
    _meta: {
      description: 'Enable Streams Canvas',
    },
  },
  'observability:nightshiftContinuousOnboardingEnabled': {
    type: 'boolean',
    _meta: {
      description:
        'Non-default value of whether continuous knowledge indicator onboarding is enabled.',
    },
  },
  'observability:nightshiftContinuousOnboardingIntervalHours': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the minimum hours between continuous knowledge indicator onboarding runs per source.',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryEnabled': {
    type: 'boolean',
    _meta: {
      description:
        'Non-default value of whether scheduled Significant Events discovery is enabled.',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryDetectionIntervalMinutes': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the scheduled Significant Events detection interval (minutes).',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryDetectionBucketIntervalMinutes': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the scheduled Significant Events detection bucket interval (minutes).',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryDetectionLookbackMinutes': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the scheduled Significant Events detection lookback window (minutes).',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryTargetCoverageMinutes': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the scheduled Significant Events target coverage window (minutes).',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryReviewIntervalMinutes': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the scheduled Significant Events review interval (minutes).',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryDiscoveryBatchSize': {
    type: 'long',
    _meta: {
      description: 'Non-default value of the scheduled Significant Events discovery batch size.',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryTriageBatchSize': {
    type: 'long',
    _meta: {
      description: 'Non-default value of the scheduled Significant Events triage batch size.',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryMaxReviewPasses': {
    type: 'long',
    _meta: {
      description: 'Non-default value of the scheduled Significant Events maximum review passes.',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryFlakyRuleDetectionThreshold': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the scheduled Significant Events flaky rule detection threshold.',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryFlakyRuleProbeAfterMinutes': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the scheduled Significant Events flaky rule probe interval (minutes).',
    },
  },
  'observability:streamsSigEventsScheduledDiscoveryFlakyRuleExemptSeverityScore': {
    type: 'long',
    _meta: {
      description:
        'Non-default value of the scheduled Significant Events flaky rule severity exemption.',
    },
  },
  'observability:enableDiagnosticMode': {
    type: 'boolean',
    _meta: {
      description: 'Enable diagnostic mode',
    },
  },
  'observability:nightshiftDeveloperMode': {
    type: 'boolean',
    _meta: {
      description: 'Non-default value of whether Nightshift developer mode is enabled.',
    },
  },
  'genAiSettings:defaultAIConnector': {
    type: 'keyword',
    _meta: {
      description: 'Default AI connector',
    },
  },
  'genAiSettings:defaultAIConnectorOnly': {
    type: 'boolean',
    _meta: {
      description: 'Restrict to default AI connector only',
    },
  },
  'agentBuilder:prePromptWorkflowIds': {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Pre-prompt workflow IDs',
      },
    },
  },
  'securitySolution:entityStoreEnableV2': {
    type: 'boolean',
    _meta: {
      description: 'Switches the Entity Store Engine to v2',
    },
  },
  'securitySolution:alertAnalysisWorkflowEnabled': {
    type: 'boolean',
    _meta: { description: 'Whether the managed alert analysis workflow is enabled' },
  },
  'securitySolution:alertAnalysisWorkflowAutoCloseEnabled': {
    type: 'boolean',
    _meta: {
      description: 'Auto-close alerts validated as false positives by the alert analysis workflow',
    },
  },
  'securitySolution:alertAnalysisWorkflowAutoCloseConfidenceScoreMinThreshold': {
    type: 'float',
    _meta: {
      description: 'Minimum false positive confidence score for auto-closing alerts',
    },
  },
  'securitySolution:alertAnalysisWorkflowAutoCloseConfidenceScoreMaxThreshold': {
    type: 'float',
    _meta: {
      description: 'Maximum false positive confidence score for auto-closing alerts',
    },
  },
  'securitySolution:alertAnalysisWorkflowConnectorId': {
    type: 'keyword',
    _meta: { description: 'AI connector used by the alert analysis workflow' },
  },
  'securitySolution:alertAnalysisWorkflowAgentId': {
    type: 'keyword',
    _meta: {
      description:
        'Agent used by the alert analysis workflow (value is redacted; the setting is sensitive)',
    },
  },
  'securitySolution:alertAnalysisWorkflowCreateConversation': {
    type: 'boolean',
    _meta: {
      description: 'Whether the AI agent creates a new conversation per alert analysis',
    },
  },
  'securitySolution:alertAnalysisWorkflowUsePrompt': {
    type: 'boolean',
    _meta: {
      description:
        'Whether the alert analysis workflow classifies with a single prompt instead of an AI agent',
    },
  },
  'securitySolution:alertAnalysisWorkflowTagPrefix': {
    type: 'keyword',
    _meta: {
      description: 'Prefix for the tags the alert analysis workflow adds to analyzed alerts',
    },
  },
  'cloudSecurityPosture:graphRuntimeEvaluationsEnabled': {
    type: 'boolean',
    _meta: {
      description:
        'Enables integration-specific entity enrichment in the Security graph (actor sub-type, target identity, display names).',
    },
  },
  'cloudSecurityPosture:graphShowUnknownTargetEnabled': {
    type: 'boolean',
    _meta: {
      description:
        'Enables displaying nodes whose target entity is unknown or unresolved in the Security graph.',
    },
  },
  'elasticRamen:enabled': {
    type: 'boolean',
    _meta: {
      description: 'Non-default value of setting.',
    },
  },
  'query_activity:minRunningTime': {
    type: 'long',
    _meta: {
      description: 'Non-default value of setting.',
    },
  },
  'genAiSettings:tokenUsageTracking': {
    type: 'boolean',
    _meta: {
      description: 'Enable token usage tracking in Kibana',
    },
  },
  'genAiSettings:inferenceStreaming': {
    type: 'boolean',
    _meta: {
      description:
        'Enables streaming of LLM interactions in Kibana. When disabled, forces Kibana to use non-streaming inference requests.',
    },
  },
  'alerting:v1:showV1ObservabilityAlertsTable': {
    type: 'boolean',
    _meta: {
      description:
        'Whether the V1 Observability alerts table is shown when Alerting v2 is enabled.',
    },
  },
};
