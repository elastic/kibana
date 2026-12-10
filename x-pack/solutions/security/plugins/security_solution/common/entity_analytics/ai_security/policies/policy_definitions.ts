/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The AI security policies. Each is an alerting v2 (Universal Alerting) rule in the space:
 * its ES|QL reads source records, never a session summary, and returns the exact source reference
 * of every action it evaluates. The rule's version is the policy's revision.
 */

import { defaultRiskScoreBySeverity } from '../../../detection_engine/constants';

export type AiPolicyId =
  | 'claude-code-outside-domain'
  | 'launch-outside-domain'
  | 'tool-not-approved'
  | 'permission-prompts-off-outside-host'
  | 'connector-action-not-approved'
  | 'mcp-server-not-approved';

/**
 * What a policy's approved values are: account domains, tool names, machine names, hosted connector actions
 * (`connector:action`), or MCP server names.
 */
export type PolicyValueKind = 'domain' | 'tool' | 'host' | 'connector_action' | 'mcp_server';

export type PolicySourceId = 'claude_code' | 'endpoint' | 'chatgpt_enterprise';

type PolicyMatchInput = { readonly field: string } | { readonly value: string };

const CLAUDE_ACCOUNT = 'user.email';
const ENDPOINT_ACCOUNT = 'process.ai_agent.email';
const ENDPOINT_TOOL = 'process.ai_agent.name';
const CLAUDE_TOOL = 'claude_code';
const CHATGPT_DETAILS = 'openai_chatgpt_enterprise.custom_agents_log.event_details';

export interface AiPolicyDefinition {
  readonly id: AiPolicyId;
  readonly name: string;
  /** One sentence for the Policies tab. */
  readonly purpose: string;
  readonly valueKind: PolicyValueKind;
  /** The sources the policy reads, as the Policies tab names them. */
  readonly sources: readonly PolicySourceId[];
  readonly matchInputs: Readonly<Partial<Record<PolicySourceId, PolicyMatchInput>>>;
  /** What one action is, for this policy. */
  readonly unit: 'tool call' | 'launch' | 'tool call or launch' | 'connector call';
  /** What the approved values are called on the page. */
  readonly valuesLabel: string;
  /** Approved values a new policy starts with. */
  readonly defaultApproved: readonly string[];
  /**
   * How serious a finding of this policy is. Each finding carries the risk score Security gives that
   * severity. These are placeholders for a reviewer to set.
   */
  readonly severity: PolicySeverity;
  /** The OWASP Top 10 for Agentic Applications IDs the policy was derived from. A policy not derived from the list has none. */
  readonly owaspIds?: readonly OwaspAgenticId[];
}

export type OwaspAgenticId = 'ASI02' | 'ASI04' | 'ASI05' | 'ASI09';

export type PolicySeverity = keyof typeof defaultRiskScoreBySeverity;

/** The risk score a finding of the policy carries, from Security's own score for its severity. */
export const getPolicyRiskScore = (severity: PolicySeverity): number =>
  defaultRiskScoreBySeverity[severity];

export const AI_POLICIES: readonly AiPolicyDefinition[] = [
  {
    id: 'claude-code-outside-domain',
    name: 'Claude Code tool call through an account outside the approved domains',
    purpose:
      'A Claude Code tool call, whether it succeeded or failed, made through an account whose email domain is not approved.',
    valueKind: 'domain',
    sources: ['claude_code'],
    matchInputs: { claude_code: { field: CLAUDE_ACCOUNT } },
    unit: 'tool call',
    valuesLabel: 'Approved domains',
    defaultApproved: ['example.org'],
    severity: 'medium',
  },
  {
    id: 'launch-outside-domain',
    name: 'AI tool launched through an account outside the approved domains',
    purpose:
      'An AI tool Elastic Defend saw launched through an account whose email domain is not approved.',
    valueKind: 'domain',
    sources: ['endpoint'],
    matchInputs: { endpoint: { field: ENDPOINT_ACCOUNT } },
    unit: 'launch',
    valuesLabel: 'Approved domains',
    defaultApproved: ['example.org'],
    severity: 'medium',
  },
  {
    id: 'tool-not-approved',
    name: 'AI tool that is not on the approved list',
    purpose:
      'An AI tool launched on a machine, or a Claude Code tool call, where the tool is not on the approved list.',
    valueKind: 'tool',
    sources: ['endpoint', 'claude_code'],
    matchInputs: { endpoint: { field: ENDPOINT_TOOL }, claude_code: { value: CLAUDE_TOOL } },
    unit: 'tool call or launch',
    valuesLabel: 'Approved tools',
    defaultApproved: ['claude_code'],
    severity: 'low',
  },
  {
    id: 'permission-prompts-off-outside-host',
    name: 'AI tool launched with permission prompts off on a machine that is not approved',
    purpose:
      'An AI tool Elastic Defend saw launched with a flag that turns its permission prompts off, on a machine that is not approved.',
    valueKind: 'host',
    sources: ['endpoint'],
    matchInputs: { endpoint: { field: 'host.name' } },
    unit: 'launch',
    valuesLabel: 'Approved machines',
    defaultApproved: [],
    severity: 'medium',
    owaspIds: ['ASI02', 'ASI05', 'ASI09'],
  },
  {
    id: 'connector-action-not-approved',
    name: 'Hosted agent connector action that is not approved',
    purpose:
      'A ChatGPT Enterprise agent run that called a connector action, such as Google Drive write, that is not approved.',
    valueKind: 'connector_action',
    sources: ['chatgpt_enterprise'],
    // The compared value is the connector's ID and the action's name, joined by a colon.
    matchInputs: { chatgpt_enterprise: { field: `${CHATGPT_DETAILS}.connector_id:action_name` } },
    unit: 'connector call',
    valuesLabel: 'Approved connector actions',
    defaultApproved: ['jira:read'],
    severity: 'medium',
    owaspIds: ['ASI02'],
  },
  {
    id: 'mcp-server-not-approved',
    name: 'Claude Code tool call through an MCP server that is not approved',
    purpose: 'A Claude Code tool call made through an MCP server that is not on the approved list.',
    valueKind: 'mcp_server',
    sources: ['claude_code'],
    matchInputs: { claude_code: { field: 'claude_code.events.mcp_server_name' } },
    unit: 'tool call',
    valuesLabel: 'Approved MCP servers',
    defaultApproved: ['github', 'memory'],
    severity: 'low',
    owaspIds: ['ASI04'],
  },
];

export const getPolicy = (id: string): AiPolicyDefinition | undefined =>
  AI_POLICIES.find((policy) => policy.id === id);

/**
 * The id of the policy's rule in the space. Universal Alerting rule IDs are unique across spaces on this
 * build (a second space creating the same ID gets a 409), so the space is part of the ID.
 */
export const getPolicyRuleIdPrefix = (space: string): string => `ai-security-${space}-`;

export const getPolicyRuleId = (id: AiPolicyId, space: string): string =>
  `${getPolicyRuleIdPrefix(space)}${id}`;

export const getPolicyIdFromRuleId = (ruleId: string, space: string): AiPolicyId | undefined =>
  AI_POLICIES.find((policy) => getPolicyRuleId(policy.id, space) === ruleId)?.id;

/** How far back a rule reads on each run, and the window the preview reads. */
export const POLICY_LOOKBACK = '7d';
export const POLICY_SCHEDULE = '15m';

export const APPROVED_TAG_PREFIX = 'approved:';
const POLICY_TAG_PREFIX = 'policy:';

const DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const TOOL_PATTERN = /^[a-z0-9][a-z0-9_.-]*$/;
/** A machine name: a host name or a name from a cloud provider, which may carry dots and dashes. */
const HOST_PATTERN = TOOL_PATTERN;
/** A connector's ID and one of its actions, joined by one `:`, as `google_drive:write`. */
const CONNECTOR_ACTION_PATTERN = /^[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_.-]*$/;
/** An MCP server's name, which a user chooses and may hold a space or a dot. */
const MCP_SERVER_PATTERN = /^[a-z0-9][a-z0-9 _.-]*$/;

const VALUE_PATTERNS: Readonly<Record<PolicyValueKind, RegExp>> = {
  domain: DOMAIN_PATTERN,
  tool: TOOL_PATTERN,
  host: HOST_PATTERN,
  connector_action: CONNECTOR_ACTION_PATTERN,
  mcp_server: MCP_SERVER_PATTERN,
};

/** A value as a policy stores it: trimmed and lower-cased, or undefined where it isn't one. */
export const normalisePolicyValue = (kind: PolicyValueKind, value: string): string | undefined => {
  const trimmed = value.trim().toLowerCase();
  return VALUE_PATTERNS[kind].test(trimmed) ? trimmed : undefined;
};

/** What an action says of the value its policy compares, from a finding or a preview action. */
export interface PolicyObservation {
  readonly domain?: string;
  readonly tool?: string;
  readonly hostName?: string;
  readonly connectorAction?: string;
  readonly mcpServer?: string;
}

/**
 * The value a policy compared for an action, in the form its approved values take. One way to read it for
 * every kind of policy, so a page never picks the field by the kind's name.
 */
export const getObservedValue = (
  { valueKind }: Pick<AiPolicyDefinition, 'valueKind'>,
  observation: PolicyObservation
): string | undefined => {
  switch (valueKind) {
    case 'domain':
      return observation.domain;
    case 'tool':
      return observation.tool;
    case 'host':
      return observation.hostName?.trim().toLowerCase();
    case 'connector_action':
      return observation.connectorAction;
    case 'mcp_server':
      return observation.mcpServer;
  }
};

export const normalisePolicyValues = (kind: PolicyValueKind, values: readonly string[]): string[] =>
  [...new Set(values.flatMap((value) => normalisePolicyValue(kind, value) ?? []))].sort();

const quote = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** The address check: one `@`, and a domain with a dot. The same rule evaluates and previews. */
const USABLE_EMAIL = '"""[^\\s@]+@[^\\s@.]+([.][^\\s@.]+)+"""';

const emailParts = (field: string): string[] => [
  `| EVAL account_email = TRIM(${field})`,
  '| EVAL domain = TO_LOWER(MV_LAST(SPLIT(account_email, "@")))',
  `| EVAL usable = COALESCE(account_email RLIKE ${USABLE_EMAIL}, false)`,
];

interface PolicyQueryParts {
  /** Reads the source and works out `usable`, `action_key` and the value the policy compares. */
  readonly source: string[];
  /** The column the approved values are compared with. */
  readonly valueColumn: 'domain' | 'tool' | 'host_name' | 'connector_action' | 'mcp_server';
  /** The columns every returned row carries, so a finding can open its exact source record. */
  readonly keep: readonly string[];
}

const CLAUDE_CODE_FROM = (space: string): string =>
  `FROM logs-claude_code.events*-${space} METADATA _index, _id`;
const ENDPOINT_FROM = (space: string): string =>
  `FROM logs-endpoint*.events.process-${space} METADATA _index, _id`;

/**
 * The first process of a tool. A process Defend marks as the tool and not as a descendant is also the tool
 * running its own binary again, as `cursor-agent` does through `node` and Claude Code does as `rg`. That has
 * a parent running the same executable, so it is left out. The sessions read the same way: a re-exec is an
 * own process whose parent is also an own process, and no root. Over the generated data the two agree.
 */
const ENDPOINT_LAUNCH =
  '(process.ai_agent.name IS NOT NULL AND (process.ai_agent.is_descendant IS NULL OR process.ai_agent.is_descendant == false) AND (process.parent.executable IS NULL OR process.parent.executable != process.executable) AND (MV_CONTAINS(event.action, "exec") OR MV_CONTAINS(event.action, "fork")))';

/**
 * The arguments that turn an AI tool's permission prompts off, as the demo's "GenAI CLI Started with Unsafe
 * Permission Bypass" rule reads them, so the policy and the alert agree where they can. Only the arguments
 * that stand alone are read, and the `--permission-mode` pair that Claude Code takes as two arguments. The
 * rule's command-line patterns, its `-y` and its `--approval-mode` forms are left out.
 */
const BYPASS_ARGS = [
  '--dangerously-skip-permissions',
  '--allow-dangerously-skip-permissions',
  '--permission-mode=bypassPermissions',
  '--dangerously-bypass-approvals-and-sandbox',
  '--full-auto',
  '--yolo',
  '--autopilot',
  '--allow-all',
  '--allow-all-tools',
  '--allow-all-paths',
  '--allow-all-urls',
];
const PERMISSION_BYPASS = `(${[
  ...BYPASS_ARGS.map((arg) => `MV_CONTAINS(process.args, ${quote(arg)})`),
  '(MV_CONTAINS(process.args, "--permission-mode") AND MV_CONTAINS(process.args, "bypassPermissions"))',
].join(' OR ')})`;

const CHATGPT_FROM = (space: string): string =>
  `FROM logs-openai_chatgpt_enterprise.custom_agents_log*-${space} METADATA _index, _id`;

const CLAUDE_ACTION_KEY =
  'CASE(claude_code.events.session.id IS NOT NULL AND gen_ai.tool.call.id IS NOT NULL, CONCAT(claude_code.events.session.id, "|", gen_ai.tool.call.id), CONCAT(_index, "|", _id))';

/**
 * What a finding says for the risk engine, under the names the Entity Store reads: the vendor account as
 * `user.email` with the tool as `event.module`, the machine as `host.id` where the source has one, and a
 * numeric `risk_score` from the policy's severity. The operating system account stays in the evidence as
 * `os_user`, a name the store doesn't read, so a shared `ec2-user` doesn't stand in for the requester.
 */
const riskEvals = (id: AiPolicyId, moduleExpr: string, emailExpr?: string): string[] => {
  const severity = getPolicy(id)?.severity ?? 'low';
  return [
    `| EVAL event.module = ${moduleExpr}${emailExpr ? `, user.email = ${emailExpr}` : ''}`,
    `| EVAL severity = "${severity}", risk_score = ${getPolicyRiskScore(severity)}`,
  ];
};

const getQueryParts = (id: AiPolicyId, space: string): PolicyQueryParts => {
  switch (id) {
    case 'permission-prompts-off-outside-host':
      return {
        valueColumn: 'host_name',
        source: [
          ENDPOINT_FROM(space),
          `| WHERE ${ENDPOINT_LAUNCH} AND ${PERMISSION_BYPASS}`,
          '| EVAL host_name = TO_LOWER(TRIM(host.name))',
          '| EVAL usable = host_name IS NOT NULL AND host_name != ""',
          '| EVAL action_key = CONCAT(host.id, "|", process.entity_id)',
          '| EVAL source = "endpoint"',
          ...riskEvals(id, 'TO_LOWER(process.ai_agent.name)', 'process.ai_agent.email'),
          '| EVAL os_user = user.name',
        ],
        keep: [
          '@timestamp',
          '_index',
          '_id',
          'action_key',
          'source',
          'process.entity_id',
          'process.executable',
          'process.command_line',
          'host.id',
          'host.name',
          'host_name',
          'os_user',
          'user.email',
          'event.module',
          'severity',
          'risk_score',
        ],
      };
    case 'connector-action-not-approved':
      return {
        valueColumn: 'connector_action',
        source: [
          CHATGPT_FROM(space),
          '| WHERE event.action == "connector_call_requested"',
          `| EVAL connector_action = TO_LOWER(CONCAT(TRIM(${CHATGPT_DETAILS}.connector_id), ":", TRIM(${CHATGPT_DETAILS}.action_name)))`,
          '| EVAL usable = connector_action IS NOT NULL',
          `| EVAL run_id = ${CHATGPT_DETAILS}.run_id`,
          '| EVAL action_key = CASE(run_id IS NOT NULL AND gen_ai.tool.call.id IS NOT NULL, CONCAT(run_id, "|", gen_ai.tool.call.id), CONCAT(_index, "|", _id))',
          '| EVAL source = "chatgpt_enterprise"',
          '| EVAL is_mock = MV_CONTAINS(tags, "poc-mock")',
          ...riskEvals(id, '"chatgpt_enterprise"', 'user.email'),
        ],
        keep: [
          '@timestamp',
          '_index',
          '_id',
          'action_key',
          'source',
          'run_id',
          'gen_ai.tool.call.id',
          'gen_ai.tool.name',
          'event.outcome',
          'connector_action',
          'is_mock',
          'user.email',
          'event.module',
          'severity',
          'risk_score',
        ],
      };
    case 'mcp-server-not-approved':
      return {
        valueColumn: 'mcp_server',
        source: [
          CLAUDE_CODE_FROM(space),
          '| WHERE event.action == "tool_result" AND claude_code.events.mcp_server_name IS NOT NULL',
          '| EVAL mcp_server = TO_LOWER(TRIM(claude_code.events.mcp_server_name))',
          '| EVAL usable = mcp_server != ""',
          `| EVAL action_key = ${CLAUDE_ACTION_KEY}`,
          '| EVAL source = "claude_code"',
          ...riskEvals(id, '"claude_code"', 'user.email'),
        ],
        keep: [
          '@timestamp',
          '_index',
          '_id',
          'action_key',
          'source',
          'claude_code.events.session.id',
          'gen_ai.tool.call.id',
          'gen_ai.tool.name',
          'event.outcome',
          'mcp_server',
          'user.email',
          'event.module',
          'severity',
          'risk_score',
        ],
      };
    case 'claude-code-outside-domain':
      return {
        valueColumn: 'domain',
        source: [
          CLAUDE_CODE_FROM(space),
          '| WHERE event.action == "tool_result"',
          ...emailParts(CLAUDE_ACCOUNT),
          `| EVAL action_key = ${CLAUDE_ACTION_KEY}`,
          '| EVAL source = "claude_code"',
          ...riskEvals(id, '"claude_code"'),
        ],
        keep: [
          '@timestamp',
          '_index',
          '_id',
          'action_key',
          'source',
          'claude_code.events.session.id',
          'gen_ai.tool.call.id',
          'gen_ai.tool.name',
          'event.outcome',
          'user.email',
          'event.module',
          'severity',
          'risk_score',
          'domain',
        ],
      };
    case 'launch-outside-domain':
      return {
        valueColumn: 'domain',
        source: [
          ENDPOINT_FROM(space),
          `| WHERE ${ENDPOINT_LAUNCH}`,
          ...emailParts(ENDPOINT_ACCOUNT),
          '| EVAL action_key = CONCAT(host.id, "|", process.entity_id)',
          '| EVAL source = "endpoint"',
          ...riskEvals(id, 'TO_LOWER(process.ai_agent.name)', 'process.ai_agent.email'),
          '| EVAL os_user = user.name',
        ],
        keep: [
          '@timestamp',
          '_index',
          '_id',
          'action_key',
          'source',
          'process.entity_id',
          'process.executable',
          'host.id',
          'host.name',
          'os_user',
          'user.email',
          'event.module',
          'severity',
          'risk_score',
          'domain',
        ],
      };
    case 'tool-not-approved':
      return {
        valueColumn: 'tool',
        source: [
          `FROM logs-endpoint*.events.process-${space}, logs-claude_code.events*-${space} METADATA _index, _id`,
          `| WHERE ${ENDPOINT_LAUNCH} OR event.action == "tool_result"`,
          '| EVAL source = CASE(process.ai_agent.name IS NOT NULL, "endpoint", "claude_code")',
          `| EVAL tool = CASE(source == "endpoint", TO_LOWER(${ENDPOINT_TOOL}), "${CLAUDE_TOOL}")`,
          ...riskEvals(id, 'tool', 'COALESCE(process.ai_agent.email, user.email)'),
          '| EVAL os_user = CASE(source == "endpoint", user.name, NULL)',
          '| EVAL usable = tool IS NOT NULL AND tool != ""',
          `| EVAL action_key = CASE(source == "endpoint", CONCAT(host.id, "|", process.entity_id), ${CLAUDE_ACTION_KEY})`,
        ],
        keep: [
          '@timestamp',
          '_index',
          '_id',
          'action_key',
          'source',
          'claude_code.events.session.id',
          'gen_ai.tool.call.id',
          'gen_ai.tool.name',
          'event.outcome',
          'process.entity_id',
          'process.executable',
          'host.id',
          'host.name',
          'os_user',
          'tool',
          'user.email',
          'event.module',
          'severity',
          'risk_score',
        ],
      };
  }
};

const notApproved = (column: string, approved: readonly string[]): string =>
  approved.length > 0
    ? `WHERE NOT (${column} IN (${approved.map(quote).join(', ')}))`
    : 'WHERE true';

/** The columns a rule row carries, which a finding reads back out of the rule event's `data`. */
export const getPolicyColumns = (id: AiPolicyId): readonly string[] => getQueryParts(id, 'x').keep;

/** The rule's base query: only the rows the policy can evaluate. */
export const buildPolicyBaseQuery = (id: AiPolicyId, space: string): string => {
  const { source, keep } = getQueryParts(id, space);
  return [...source, '| WHERE usable', `| KEEP ${keep.join(', ')}`].join(' ');
};

/** The rule's breach segment: what the approved values don't cover. */
export const buildPolicyBreachSegment = (id: AiPolicyId, approved: readonly string[]): string =>
  notApproved(getQueryParts(id, 'x').valueColumn, approved);

/**
 * The preview: every action the policy reads in the window, with what it would do with it. `match`
 * would raise a finding, `approved` is covered by an approved value, and `cannot_evaluate` has no
 * usable address (or no tool), so no rule can judge it. The engine records nothing for the last, so
 * the page works that count out here.
 */
export const buildPolicyPreviewQuery = (
  id: AiPolicyId,
  space: string,
  approved: readonly string[],
  limit = 2000
): string => {
  const { source, keep, valueColumn } = getQueryParts(id, space);
  const approvedClause =
    approved.length > 0 ? `${valueColumn} IN (${approved.map(quote).join(', ')})` : 'false';
  return [
    ...source,
    `| WHERE @timestamp >= NOW() - ${POLICY_LOOKBACK.replace('d', ' days')}`,
    `| EVAL evaluation = CASE(NOT usable, "cannot_evaluate", ${approvedClause}, "approved", "match")`,
    `| KEEP ${[...new Set([...keep, 'usable', 'evaluation'])].join(', ')}`,
    '| SORT @timestamp DESC',
    `| LIMIT ${limit}`,
  ].join(' ');
};

export interface PolicyRuleBody {
  readonly kind: 'alert';
  readonly enabled: boolean;
  readonly metadata: { readonly name: string; readonly tags: readonly string[] };
  readonly schedule: { readonly every: string; readonly lookback: string };
  readonly time_field: '@timestamp';
  readonly query: { readonly base: string; readonly breach: { readonly segment: string } };
  readonly recovery: { readonly strategy: 'no_breach' };
  readonly no_data: { readonly strategy: 'ignore' };
  readonly grouping: { readonly fields: readonly string[] };
}

/**
 * The body of a policy's rule for the approved values. Each action is its own group, so the engine
 * keeps one series per action. The approved values are in the tags too, so a revision's snapshot
 * says what it approved. A policy only detects: the rule has no action.
 */
export const buildPolicyRuleBody = ({
  id,
  space,
  approved,
  enabled = true,
}: {
  id: AiPolicyId;
  space: string;
  approved: readonly string[];
  enabled?: boolean;
}): PolicyRuleBody => {
  const policy = getPolicy(id);
  if (!policy) throw new Error(`Unknown policy ${id}`);
  const values = normalisePolicyValues(policy.valueKind, approved);
  return {
    kind: 'alert',
    enabled,
    metadata: {
      name: policy.name,
      tags: [
        'ai-security',
        `${POLICY_TAG_PREFIX}${id}`,
        ...values.map((value) => `${APPROVED_TAG_PREFIX}${value}`),
      ],
    },
    schedule: { every: POLICY_SCHEDULE, lookback: POLICY_LOOKBACK },
    time_field: '@timestamp',
    query: {
      base: buildPolicyBaseQuery(id, space),
      breach: { segment: buildPolicyBreachSegment(id, values) },
    },
    recovery: { strategy: 'no_breach' },
    no_data: { strategy: 'ignore' },
    grouping: { fields: ['action_key'] },
  };
};

/** The approved values a rule's tags carry. */
export const getApprovedFromTags = (tags: readonly string[] | undefined): string[] =>
  (tags ?? [])
    .filter((tag) => tag.startsWith(APPROVED_TAG_PREFIX))
    .map((tag) => tag.slice(APPROVED_TAG_PREFIX.length))
    .sort();
