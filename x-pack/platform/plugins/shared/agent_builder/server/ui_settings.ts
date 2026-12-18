/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { UiSettingsServiceSetup } from '@kbn/core-ui-settings-server';
import { i18n } from '@kbn/i18n';
import {
  DEFAULT_TOOL_QUERY_TIMEOUT_SECONDS,
  MAX_TOOL_QUERY_TIMEOUT_SECONDS,
} from '@kbn/agent-builder-common';
import {
  AGENT_BUILDER_NAV_ENABLED_SETTING_ID,
  AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID,
  AGENT_BUILDER_BASH_SUPPORT_SETTING_ID,
  AGENT_BUILDER_API_DISCOVERY_SETTING_ID,
  AGENT_BUILDER_THREADS_SETTING_ID,
  AGENT_BUILDER_INCLUDE_FROZEN_BY_DEFAULT_SETTING_ID,
  AGENT_BUILDER_TOOL_QUERY_TIMEOUT_ENABLED_SETTING_ID,
  AGENT_BUILDER_TOOL_QUERY_TIMEOUT_SETTING_ID,
  AGENT_BUILDER_TRACING_ENABLED_SETTING_ID,
  AGENT_BUILDER_TRACING_USER_PROMPTS_SETTING_ID,
  AGENT_BUILDER_TRACING_LLM_RESPONSES_SETTING_ID,
  AGENT_BUILDER_TRACING_TOOL_DETAILS_SETTING_ID,
  AGENT_BUILDER_TRACING_SYSTEM_PROMPT_SETTING_ID,
  AGENT_BUILDER_TRACING_REAL_NAMES_SETTING_ID,
  AGENT_BUILDER_TRACING_REAL_IDS_SETTING_ID,
  AGENT_BUILDER_TRACING_USER_DATA_SETTING_ID,
} from '@kbn/management-settings-ids';

export const registerUISettings = ({ uiSettings }: { uiSettings: UiSettingsServiceSetup }) => {
  uiSettings.register({
    [AGENT_BUILDER_NAV_ENABLED_SETTING_ID]: {
      description: i18n.translate('xpack.agentBuilder.uiSettings.nav.description', {
        defaultMessage: 'Enables the Elastic Agent Builder icon in the global navigation bar.',
      }),
      name: i18n.translate('xpack.agentBuilder.uiSettings.nav.name', {
        defaultMessage: 'Elastic Agent Builder Navigation Icon',
      }),
      schema: schema.boolean(),
      value: false,
      technicalPreview: true,
      requiresPageReload: true,
      readonly: true,
      readonlyMode: 'ui',
    },
    [AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID]: {
      description: i18n.translate(
        'xpack.agentBuilder.uiSettings.experimentalFeatures.description',
        {
          defaultMessage: 'Enables experimental features for Elastic Agent Builder.',
        }
      ),
      name: i18n.translate('xpack.agentBuilder.uiSettings.experimentalFeatures.name', {
        defaultMessage: 'Elastic Agent Builder: Experimental Features',
      }),
      schema: schema.boolean(),
      value: false,
      experimental: true,
      requiresPageReload: false,
      readonly: false,
    },
    [AGENT_BUILDER_BASH_SUPPORT_SETTING_ID]: {
      description: i18n.translate('xpack.agentBuilder.uiSettings.bashSupport.description', {
        defaultMessage:
          'Enables the experimental bash tool for Elastic Agent Builder. Disabled by default; intended for controlled experimentation.',
      }),
      name: i18n.translate('xpack.agentBuilder.uiSettings.bashSupport.name', {
        defaultMessage: 'Elastic Agent Builder: Bash Tool',
      }),
      schema: schema.boolean(),
      value: false,
      experimental: true,
      requiresPageReload: false,
      readonly: false,
    },
    [AGENT_BUILDER_API_DISCOVERY_SETTING_ID]: {
      description: i18n.translate('xpack.agentBuilder.uiSettings.apiDiscovery.description', {
        defaultMessage:
          'Enables Elastic Agent Builder to browse the full Elasticsearch and Kibana API surface to find operations.',
      }),
      name: i18n.translate('xpack.agentBuilder.uiSettings.apiDiscovery.name', {
        defaultMessage: 'Elastic Agent Builder: API Discovery',
      }),
      schema: schema.boolean(),
      value: false,
      technicalPreview: true,
      requiresPageReload: false,
      readonly: false,
    },
    [AGENT_BUILDER_THREADS_SETTING_ID]: {
      description: i18n.translate('xpack.agentBuilder.uiSettings.threads.description', {
        defaultMessage:
          'Enables threads in Elastic Agent Builder. Disabled by default while the feature is under development.',
      }),
      name: i18n.translate('xpack.agentBuilder.uiSettings.threads.name', {
        defaultMessage: 'Elastic Agent Builder: Threads',
      }),
      schema: schema.boolean(),
      value: false,
      experimental: true,
      requiresPageReload: true,
      readonly: false,
    },
    [AGENT_BUILDER_INCLUDE_FROZEN_BY_DEFAULT_SETTING_ID]: {
      description: i18n.translate(
        'xpack.agentBuilder.uiSettings.includeFrozenByDefault.description',
        {
          defaultMessage:
            'Makes the built-in Agent Builder tools include frozen tier data by default.',
        }
      ),
      name: i18n.translate('xpack.agentBuilder.uiSettings.includeFrozenByDefault.name', {
        defaultMessage: 'Elastic Agent Builder: Include frozen tier data by default',
      }),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: false,
    },
    [AGENT_BUILDER_TOOL_QUERY_TIMEOUT_ENABLED_SETTING_ID]: {
      description: i18n.translate(
        'xpack.agentBuilder.uiSettings.toolQueryTimeoutEnabled.description',
        {
          defaultMessage:
            'Applies the Elastic Agent Builder: Elasticsearch query timeout setting to the Agent Builder tools that run Elasticsearch queries (custom ES|QL tools, execute_esql and execute_api). When off, the Elasticsearch request timeout of this deployment applies.',
        }
      ),
      name: i18n.translate('xpack.agentBuilder.uiSettings.toolQueryTimeoutEnabled.name', {
        defaultMessage: 'Elastic Agent Builder: Override the Elasticsearch query timeout',
      }),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: false,
    },
    [AGENT_BUILDER_TOOL_QUERY_TIMEOUT_SETTING_ID]: {
      description: i18n.translate('xpack.agentBuilder.uiSettings.toolQueryTimeout.description', {
        defaultMessage:
          'Maximum number of seconds the Agent Builder tools that run Elasticsearch queries (custom ES|QL tools, execute_esql and execute_api) wait for a response before giving up. Ignored unless the Elastic Agent Builder: Override the Elasticsearch query timeout setting is on. The maximum is {max}.',
        values: { max: MAX_TOOL_QUERY_TIMEOUT_SECONDS },
      }),
      name: i18n.translate('xpack.agentBuilder.uiSettings.toolQueryTimeout.name', {
        defaultMessage: 'Elastic Agent Builder: Elasticsearch query timeout (seconds)',
      }),
      schema: schema.number({ min: 1, max: MAX_TOOL_QUERY_TIMEOUT_SECONDS }),
      value: DEFAULT_TOOL_QUERY_TIMEOUT_SECONDS,
      requiresPageReload: false,
      readonly: false,
    },
    [AGENT_BUILDER_TRACING_ENABLED_SETTING_ID]: {
      name: i18n.translate('xpack.agentBuilder.uiSettings.tracing.enabled.name', {
        defaultMessage: 'Collect conversation traces',
      }),
      description: i18n.translate('xpack.agentBuilder.uiSettings.tracing.enabled.description', {
        defaultMessage:
          'Collects OpenTelemetry traces for Agent Builder conversations and ingests them into Elasticsearch.',
      }),
      schema: schema.boolean(),
      value: true,
      requiresPageReload: false,
      readonly: true,
      readonlyMode: 'ui',
    },
    [AGENT_BUILDER_TRACING_USER_PROMPTS_SETTING_ID]: {
      name: i18n.translate('xpack.agentBuilder.uiSettings.tracing.userPrompts.name', {
        defaultMessage: 'Include user prompts in traces',
      }),
      description: i18n.translate('xpack.agentBuilder.uiSettings.tracing.userPrompts.description', {
        defaultMessage: 'User messages are not captured by default.',
      }),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: true,
      readonlyMode: 'ui',
    },
    [AGENT_BUILDER_TRACING_SYSTEM_PROMPT_SETTING_ID]: {
      name: i18n.translate('xpack.agentBuilder.uiSettings.tracing.systemPrompt.name', {
        defaultMessage: 'Include system prompt in traces',
      }),
      description: i18n.translate(
        'xpack.agentBuilder.uiSettings.tracing.systemPrompt.description',
        {
          defaultMessage: 'Agent instructions are not captured by default.',
        }
      ),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: true,
      readonlyMode: 'ui',
    },
    [AGENT_BUILDER_TRACING_LLM_RESPONSES_SETTING_ID]: {
      name: i18n.translate('xpack.agentBuilder.uiSettings.tracing.llmResponses.name', {
        defaultMessage: 'Include LLM responses in traces',
      }),
      description: i18n.translate(
        'xpack.agentBuilder.uiSettings.tracing.llmResponses.description',
        {
          defaultMessage: 'Agent responses are not captured by default.',
        }
      ),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: true,
      readonlyMode: 'ui',
    },
    [AGENT_BUILDER_TRACING_TOOL_DETAILS_SETTING_ID]: {
      name: i18n.translate('xpack.agentBuilder.uiSettings.tracing.toolDetails.name', {
        defaultMessage: 'Include tool call details in traces',
      }),
      description: i18n.translate('xpack.agentBuilder.uiSettings.tracing.toolDetails.description', {
        defaultMessage: 'Tool call arguments and results are not captured by default.',
      }),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: true,
      readonlyMode: 'ui',
    },

    [AGENT_BUILDER_TRACING_REAL_NAMES_SETTING_ID]: {
      name: i18n.translate('xpack.agentBuilder.uiSettings.tracing.realNames.name', {
        defaultMessage: 'Include real tool, agent, and conversation names in traces',
      }),
      description: i18n.translate('xpack.agentBuilder.uiSettings.tracing.realNames.description', {
        defaultMessage:
          'Tool and agent names are anonymized by default. Conversation titles are omitted by default.',
      }),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: true,
      readonlyMode: 'ui',
    },
    [AGENT_BUILDER_TRACING_REAL_IDS_SETTING_ID]: {
      name: i18n.translate('xpack.agentBuilder.uiSettings.tracing.realIds.name', {
        defaultMessage: 'Include real conversation and workflow IDs in traces',
      }),
      description: i18n.translate('xpack.agentBuilder.uiSettings.tracing.realIds.description', {
        defaultMessage: 'Conversation and workflow IDs are anonymized by default.',
      }),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: true,
      readonlyMode: 'ui',
    },
    [AGENT_BUILDER_TRACING_USER_DATA_SETTING_ID]: {
      name: i18n.translate('xpack.agentBuilder.uiSettings.tracing.userData.name', {
        defaultMessage: 'Include user data in traces',
      }),
      description: i18n.translate('xpack.agentBuilder.uiSettings.tracing.userData.description', {
        defaultMessage:
          'Real user IDs, usernames, email addresses and full names are omitted by default. A stable user.hash is kept for correlation.',
      }),
      schema: schema.boolean(),
      value: false,
      requiresPageReload: false,
      readonly: true,
      readonlyMode: 'ui',
    },
  });
};
