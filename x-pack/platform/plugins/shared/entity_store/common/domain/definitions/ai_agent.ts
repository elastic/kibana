/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityDefinitionManagedBy, ManagedEntityDefinitionWithoutId } from './entity_schema';
import { PLUGIN_ID } from '../../plugin_id';
import {
  ENTITY_SOURCE_FIELD_EVALUATION,
  getCommonFieldDescriptions,
  getEntityFieldsDescriptions,
  isNotEmptyCondition,
} from './common_fields';
import { managedValue, newestValue } from './field_retention_operations';
import type { AiAgentContext } from './ai_agent_context';
import { AI_AGENT_CONTEXT_FIELD_TYPES, getAiAgentContextFieldPath } from './ai_agent_context';
import { VENDOR_ACCOUNT_NAMESPACES } from './user_entity_constants';

/**
 * Only the agent's own events create or update an agent. A descendant can run as another OS user
 * (`sudo`), which would otherwise mint an agent for that user. The value is a string because the
 * store casts condition fields with TO_STRING in ES|QL.
 */
const agentOwnEventCondition = {
  or: [
    { field: 'process.ai_agent.is_descendant', exists: false },
    { field: 'process.ai_agent.is_descendant', eq: 'false' },
  ],
};

/**
 * Documents Defend and the osquery integration make: the agent's name, host and OS user.
 */
const hostAgentGate = {
  and: [
    isNotEmptyCondition('process.ai_agent.name'),
    isNotEmptyCondition('host.id'),
    isNotEmptyCondition('user.name'),
    agentOwnEventCondition,
  ],
};

/**
 * Claude Code's own telemetry. The vendor sees the install by its ID and the signed-in account,
 * and doesn't report the host or the OS user. The gate names the session ID, a field no Defend
 * document has, so a document matches one branch by the fields it has and never by its source.
 * The row is the account's, so a document needs the account email. One without it falls back to
 * the install ID and makes a row of its own.
 */
const claudeCodeTelemetryGate = {
  and: [
    isNotEmptyCondition('claude_code.events.session.id'),
    { or: [isNotEmptyCondition('user.email'), isNotEmptyCondition('user.id')] },
  ],
};

/**
 * Cursor sources report an account and a conversation and never an install. The telemetry export
 * names the account in `cursor.user.email`, and the audit log in `user.email` or, for a service
 * account, `cursor.audit.service_account_id`. The audit gate reads the dataset because no field in
 * an audit document is unique to it.
 */
const cursorTelemetryGate = {
  and: [isNotEmptyCondition('cursor.conversation.id'), isNotEmptyCondition('cursor.user.email')],
};
const cursorAuditGate = {
  and: [
    { field: 'event.dataset', eq: 'cursor.audit' },
    {
      or: [
        isNotEmptyCondition('user.email'),
        isNotEmptyCondition('cursor.audit.service_account_id'),
      ],
    },
  ],
};
const cursorGate = { or: [cursorTelemetryGate, cursorAuditGate] };

/**
 * A Defend event that carries the account email, the agent's own or a child process's. It makes the
 * row of one tool and one account, the ID telemetry makes. The ID has no OS user in it, so a child
 * that runs as another user (`sudo`) can't make a false install, and the gate needs no host or user.
 * A Defend event without the email makes the install, as before, and only an own event does.
 */
const defendAccountGate = {
  and: [
    isNotEmptyCondition('process.ai_agent.name'),
    isNotEmptyCondition('process.ai_agent.email'),
  ],
};

export const aiAgentEntityDefinition: ManagedEntityDefinitionWithoutId & {
  managedBy: EntityDefinitionManagedBy;
} = {
  type: 'ai_agent',
  managedBy: { kind: 'plugin', id: PLUGIN_ID },
  name: 'AI agent',
  description:
    "One person's AI agent tool, such as Mark's Claude, identified by the tool and the account email. An agent that has no account is a local install, identified by process.ai_agent.name, host.id and user.name.",
  identityField: {
    documentsFilter: {
      or: [defendAccountGate, hostAgentGate, claudeCodeTelemetryGate, cursorGate],
    },
    euidRanking: {
      branches: [
        {
          // Takes the Defend documents that carry the email first. The ID reads <email>@<tool>. Every
          // email is lower-cased where an ID is built, so it matches the account's user ID.
          when: defendAccountGate,
          ranking: [
            [
              { field: 'process.ai_agent.email', lowercase: true },
              { sep: '@' },
              { field: 'process.ai_agent.name' },
            ],
          ],
        },
        {
          // Every other Defend document makes the install, as before.
          when: hostAgentGate,
          ranking: [
            [
              { field: 'process.ai_agent.name' },
              { sep: '@' },
              { field: 'host.id' },
              { sep: '@' },
              { field: 'user.name' },
              // The namespace: a local install. A later namespace can sit beside it.
              { sep: '@local' },
            ],
          ],
        },
        {
          // The ID reads <account email>@claude_code, the row for one tool and one account. The
          // compiler rejects a literal first part, so the agent name can't lead, and the trailing
          // literal is the namespace that keeps the ID apart from Defend's. The vendor's install ID
          // is kept as `user.id` on the row. The name is set on the row by the extraction below.
          when: claudeCodeTelemetryGate,
          ranking: [
            [{ field: 'user.email', lowercase: true }, { sep: '@claude_code' }],
            [{ field: 'user.id' }, { sep: '@claude_code' }],
          ],
        },
        {
          when: cursorGate,
          ranking: [
            [{ field: 'cursor.user.email', lowercase: true }, { sep: '@cursor' }],
            [{ field: 'user.email', lowercase: true }, { sep: '@cursor' }],
            [{ field: 'cursor.audit.service_account_id' }, { sep: '@cursor' }],
          ],
        },
      ],
    },
  },
  extraction: {
    entityTypeFallback: 'AI Agent',
    fieldEvaluations: [ENTITY_SOURCE_FIELD_EVALUATION],
    whenConditionTrueSetFieldsPreAgg: [
      {
        // An account row isn't on one machine, so only an install depends on a host.
        condition: { and: [hostAgentGate, { not: isNotEmptyCondition('process.ai_agent.email') }] },
        fields: {
          'entity.relationships.depends_on.entity.id': {
            composition: { prefix: 'host:', fields: ['host.id'], sep: '' },
          },
        },
      },
      {
        // Only an install is local. The row of a tool and an account is on no machine.
        condition: { and: [hostAgentGate, { not: isNotEmptyCondition('process.ai_agent.email') }] },
        fields: { 'entity.namespace': 'local' },
      },
      {
        condition: defendAccountGate,
        fields: { 'user.email': { source: 'process.ai_agent.email' } },
      },
      {
        condition: claudeCodeTelemetryGate,
        fields: {
          'process.ai_agent.name': 'claude_code',
        },
      },
      {
        condition: cursorTelemetryGate,
        fields: {
          'process.ai_agent.name': 'cursor',
          'user.email': { source: 'cursor.user.email' },
        },
      },
      {
        condition: cursorAuditGate,
        fields: {
          'process.ai_agent.name': 'cursor',
        },
      },
      {
        // Runs last, because every branch above has set `user.email` and the tool by now. The
        // agent names the account's user ID itself, built the way the user definition builds it
        // (the tool is the namespace and the email is lower-cased), so nothing looks the person up.
        // An install has no account and names nobody.
        condition: {
          and: [
            isNotEmptyCondition('user.email'),
            {
              or: VENDOR_ACCOUNT_NAMESPACES.map((tool) => ({
                field: 'process.ai_agent.name',
                eq: tool,
              })),
            },
          ],
        },
        fields: {
          'entity.relationships.acts_on_behalf_of.entity.id': {
            composition: {
              prefix: 'user:',
              fields: ['user.email', 'process.ai_agent.name'],
              sep: '@',
              lowercase: true,
            },
          },
        },
      },
    ],
    whenConditionTrueSetFieldsAfterStats: [
      {
        // Runs after STATS, so it can only read retained fields. The row of a tool and an account is
        // named for the tool and the email. Whichever machine made it doesn't matter.
        condition: isNotEmptyCondition('user.email'),
        fields: {
          'entity.name': {
            composition: { fields: ['process.ai_agent.name', 'user.email'], sep: '@' },
          },
        },
      },
      {
        condition: {
          and: [{ not: isNotEmptyCondition('user.email') }, isNotEmptyCondition('host.name')],
        },
        fields: {
          'entity.name': {
            composition: { fields: ['process.ai_agent.name', 'user.name', 'host.name'], sep: '@' },
          },
        },
      },
      {
        condition: {
          and: [
            { not: isNotEmptyCondition('user.email') },
            { not: isNotEmptyCondition('host.name') },
          ],
        },
        fields: {
          'entity.name': {
            composition: { fields: ['process.ai_agent.name', 'user.name'], sep: '@' },
          },
        },
      },
    ],
    fields: [
      newestValue({ source: 'entity.name' }),
      newestValue({ source: 'entity.namespace' }),
      newestValue({ source: 'process.ai_agent.name' }),
      newestValue({ source: 'host.id' }),
      newestValue({ source: 'host.name' }),
      newestValue({ source: 'user.name' }),
      newestValue({ source: 'user.id' }),
      newestValue({ source: 'user.email' }),
      newestValue({ source: 'process.executable' }),
      newestValue({ source: 'process.ai_agent.api_key_auth', mapping: { type: 'boolean' } }),
      ...getCommonFieldDescriptions('entity'),
      ...getEntityFieldsDescriptions(),
      // Written by the AI agent context maintainer, never by extraction or the CRUD API.
      ...(Object.keys(AI_AGENT_CONTEXT_FIELD_TYPES) as Array<keyof AiAgentContext>).map((key) =>
        managedValue({
          destination: getAiAgentContextFieldPath(key),
          mapping: { type: AI_AGENT_CONTEXT_FIELD_TYPES[key] },
        })
      ),
    ],
  },
} as const satisfies ManagedEntityDefinitionWithoutId;
