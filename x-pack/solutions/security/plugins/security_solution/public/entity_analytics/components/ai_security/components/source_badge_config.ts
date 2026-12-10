/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import { getAgentIconType } from './agent_logo';
import {
  SEEN_BY_OSQUERY,
  SOURCE_CLAUDE_CODE_NAME,
  SOURCE_CURSOR_NAME,
  SOURCE_ENDPOINT_NAME,
  SOURCE_AGENT_BUILDER_NAME,
  SOURCE_CLAUDE_DESKTOP_NAME,
  SOURCE_GOOGLE_ADK_NAME,
  SOURCE_CODEX_NAME,
  SOURCE_CHATGPT_ENTERPRISE_NAME,
} from '../translations';

/** A source the page names. Each is a Fleet package, and its value is the package name. */
export type SourceKey =
  | 'endpoint'
  | 'claude_code'
  | 'cursor'
  | 'osquery_manager'
  | 'agent_builder'
  | 'claude_desktop'
  | 'google_adk'
  | 'codex'
  | 'chatgpt_enterprise';

export const SOURCE_CONFIG: Readonly<Record<SourceKey, { name: string; fallbackIcon: IconType }>> =
  {
    endpoint: { name: SOURCE_ENDPOINT_NAME, fallbackIcon: 'logoSecurity' },
    claude_code: { name: SOURCE_CLAUDE_CODE_NAME, fallbackIcon: getAgentIconType('claude_code') },
    cursor: { name: SOURCE_CURSOR_NAME, fallbackIcon: getAgentIconType('cursor') },
    osquery_manager: { name: SEEN_BY_OSQUERY, fallbackIcon: 'logoOsquery' },
    agent_builder: { name: SOURCE_AGENT_BUILDER_NAME, fallbackIcon: 'productAgent' },
    claude_desktop: {
      name: SOURCE_CLAUDE_DESKTOP_NAME,
      fallbackIcon: getAgentIconType('claude_code'),
    },
    google_adk: { name: SOURCE_GOOGLE_ADK_NAME, fallbackIcon: 'logoGoogleG' },
    codex: { name: SOURCE_CODEX_NAME, fallbackIcon: 'sparkles' },
    chatgpt_enterprise: { name: SOURCE_CHATGPT_ENTERPRISE_NAME, fallbackIcon: 'sparkles' },
  };

export const SOURCE_PACKAGE_NAMES: readonly string[] = Object.keys(SOURCE_CONFIG);

/** Maps an `entity.source` value, such as `endpoint-agent_activity`, to the source it came from. */
export const getSourceKey = (dataSource: string): SourceKey | undefined => {
  if (dataSource.startsWith('endpoint')) return 'endpoint';
  if (dataSource.startsWith('claude_code')) return 'claude_code';
  if (dataSource.startsWith('cursor')) return 'cursor';
  if (dataSource.startsWith('osquery')) return 'osquery_manager';
  if (dataSource.startsWith('agent_builder')) return 'agent_builder';
  if (dataSource.startsWith('claude_desktop')) return 'claude_desktop';
  if (dataSource.startsWith('google_adk')) return 'google_adk';
  if (dataSource.startsWith('codex')) return 'codex';
  if (dataSource.startsWith('openai_chatgpt_enterprise')) return 'chatgpt_enterprise';
  return undefined;
};
