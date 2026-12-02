/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { RiskSeverity } from '../../../../common/search_strategy';
import type { CriticalityLevelWithUnassigned } from '../../../../common/entity_analytics/asset_criticality/types';
import { AI_AGENT_ID_PREFIX, POC_MOCK_TAG } from './constants';
import type { AgentIdentity, AgentRow, InventoryPerson, SignedInAccount } from './types';

/** ES|QL and `_source` return a keyword as a string or an array; this reads either as an array. */
export const toStringArray = (value: unknown): string[] => {
  if (value == null) return [];
  const values = Array.isArray(value) ? value : [value];
  return values.filter((item): item is string => typeof item === 'string' && item !== '');
};

export const firstString = (value: unknown): string | undefined => toStringArray(value)[0];

export const toNumber = (value: unknown): number | undefined => {
  const single = Array.isArray(value) ? value[0] : value;
  if (typeof single === 'number' && Number.isFinite(single)) return single;
  if (typeof single === 'string' && single !== '' && Number.isFinite(Number(single))) {
    return Number(single);
  }
  return undefined;
};

/** Reads a boolean that may be mapped (`true`) or loaded from `_source` as a keyword (`"true"`). */
export const toBoolean = (value: unknown): boolean | undefined => {
  const single = Array.isArray(value) ? value[0] : value;
  if (typeof single === 'boolean') return single;
  if (single === 'true') return true;
  if (single === 'false') return false;
  return undefined;
};

/** The row's `tags` mark it as generated from a published schema rather than collected. */
export const isMockRow = (row: Record<string, unknown>): boolean =>
  toStringArray(row.tags).includes(POC_MOCK_TAG);

const RISK_LEVELS: readonly string[] = ['Unknown', 'Low', 'Moderate', 'High', 'Critical'];
export const toRiskLevel = (value: unknown): RiskSeverity | undefined => {
  const level = firstString(value);
  return level && RISK_LEVELS.includes(level) ? (level as RiskSeverity) : undefined;
};

const CRITICALITY_LEVELS: readonly string[] = [
  'low_impact',
  'medium_impact',
  'high_impact',
  'extreme_impact',
  'unassigned',
];
export const toCriticality = (value: unknown): CriticalityLevelWithUnassigned | undefined => {
  const level = firstString(value);
  return level && CRITICALITY_LEVELS.includes(level)
    ? (level as CriticalityLevelWithUnassigned)
    : undefined;
};

/**
 * Splits an install ID into its fields. The agent name and host ID never hold `@`, so anything
 * after the second `@` is the OS user name.
 */
/**
 * `ai_agent:{account email}@{tool}`: one tool for one account, like Mark's Claude. An install ID
 * starts with the tool, so the tool in front rules it out.
 */
const LOCAL_SUFFIX = '@local';

export const isAccountRowId = (entityId: string): boolean => {
  if (!entityId.startsWith(AI_AGENT_ID_PREFIX)) return false;
  const rest = entityId.slice(AI_AGENT_ID_PREFIX.length);
  return /@(claude_code|cursor)$/.test(rest) && !/^(claude_code|cursor)@/.test(rest);
};

/**
 * The hosts the agent's sessions ran on. Without session summaries an install row has its own host
 * and an account row has none.
 */
export const getMachines = (row: {
  readonly hostId: string;
  readonly hostName?: string;
  readonly sessionStats?: {
    readonly machines: ReadonlyArray<{ hostId: string; hostName?: string }>;
  };
}): Array<{ hostId: string; hostName?: string }> =>
  row.sessionStats
    ? [...row.sessionStats.machines]
    : row.hostId
    ? [{ hostId: row.hostId, hostName: row.hostName }]
    : [];

export const parseAgentId = (entityId: string): AgentIdentity | undefined => {
  if (!entityId.startsWith(AI_AGENT_ID_PREFIX) || isAccountRowId(entityId)) return undefined;
  // `ai_agent:{name}@{host.id}@{user.name}@local`. The namespace on the end is not part of the user.
  const rest = entityId.slice(AI_AGENT_ID_PREFIX.length);
  const [agentName, hostId, ...userParts] = (
    rest.endsWith(LOCAL_SUFFIX) ? rest.slice(0, -LOCAL_SUFFIX.length) : rest
  ).split('@');
  const userName = userParts.join('@');
  if (!agentName || !hostId || !userName) return undefined;
  return { entityId, agentName, hostId, userName };
};

/**
 * The identity of any agent ID. An install has its tool, host and OS user in the ID. One person's
 * tool has the tool, and no host or OS user, because it runs on whichever machines the person uses.
 */
export const getAgentIdentity = (entityId: string): AgentIdentity | undefined => {
  const install = parseAgentId(entityId);
  if (install) return install;
  if (!isAccountRowId(entityId)) return undefined;
  return {
    entityId,
    agentName: entityId.slice(entityId.lastIndexOf('@') + 1),
    hostId: '',
    userName: '',
    isAccountRow: true,
  };
};

/**
 * The version from a native install path: `~/.local/share/claude/versions/<version>` for Claude
 * Code, `~/.local/share/cursor-agent/versions/<version>/node` for Cursor CLI and
 * `/opt/homebrew/Caskroom/claude-code/<version>/claude` for Homebrew. npm, Windows and the Cursor
 * IDE have no version in the path.
 */
export const parseAgentVersion = (executable: string | undefined): string | undefined => {
  if (!executable) return undefined;
  const match =
    executable.match(/\/versions\/([^/]+)(?:\/node)?$/) ??
    executable.match(/\/Caskroom\/claude-code\/([^/]+)\/claude$/);
  return match?.[1];
};

/** The local user row an install runs as: `user:<os user>@<host.id>@local`. */
export const getLocalUserEntityId = ({ userName, hostId }: AgentIdentity): string =>
  `user:${userName}@${hostId}@local`;

export const getHostEntityId = ({ hostId }: Pick<AgentIdentity, 'hostId'>): string =>
  `host:${hostId}`;

const AGENT_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  claude_code: 'Claude Code',
  cursor: 'Cursor',
};

/** Product name for `process.ai_agent.name`, falling back to the raw value. */
export const getAgentDisplayName = (agentName: string): string =>
  AGENT_DISPLAY_NAMES[agentName] ?? agentName;

/** The account email in the ID of one person's tool: `ai_agent:{email}@{tool}`. */
export const getAccountEmail = (entityId: string): string =>
  entityId.slice(AI_AGENT_ID_PREFIX.length, entityId.lastIndexOf('@'));

/**
 * Display title of an agent. One person's tool is named for the person, such as "Avery Quinn's
 * Claude Code", or for their email when no person row is known. An install is
 * `Claude Code · ec2-user@ci-build-01`.
 */
export const getAgentTitle = (
  identity: AgentIdentity,
  hostName?: string,
  personName?: string
): string => {
  if (identity.isAccountRow) {
    return i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.accountAgentTitle', {
      defaultMessage: "{owner}''s {tool}",
      values: {
        owner: personName ?? getAccountEmail(identity.entityId),
        tool: getAgentDisplayName(identity.agentName),
      },
    });
  }
  return `${getAgentDisplayName(identity.agentName)} \u00b7 ${identity.userName}@${
    hostName ?? identity.hostId
  }`;
};

export const isClaudeCode = (agentName: string): boolean => agentName === 'claude_code';

/**
 * The accounts an install signed in with. Each resolved person with a row is one account, and a raw
 * email joins the person whose row carries it. The maintainer resolves every ID from at least one
 * of the agent's emails, so one unclaimed email and one unclaimed person are the same account.
 */
export const getSignedInAccounts = (
  { accountIds, accountEmails }: Pick<AgentRow, 'accountIds' | 'accountEmails'>,
  peopleById: ReadonlyMap<string, InventoryPerson>
): SignedInAccount[] => {
  const people = Array.from(new Set(accountIds)).flatMap((id) => {
    const person = peopleById.get(id);
    return person ? [person] : [];
  });
  const emailsByPerson = new Map<string, string[]>(people.map((person) => [person.entityId, []]));
  const unclaimedEmails: string[] = [];
  accountEmails.forEach((email) => {
    const owner = people.find((person) =>
      person.emails.some((personEmail) => personEmail.toLowerCase() === email.toLowerCase())
    );
    if (owner) emailsByPerson.get(owner.entityId)?.push(email);
    else unclaimedEmails.push(email);
  });
  const unclaimedPeople = people.filter(({ entityId }) => !emailsByPerson.get(entityId)?.length);
  if (unclaimedPeople.length === 1 && unclaimedEmails.length === 1) {
    emailsByPerson.set(unclaimedPeople[0].entityId, unclaimedEmails.splice(0, 1));
  }
  return [
    ...people.map((person) => ({ person, emails: emailsByPerson.get(person.entityId) ?? [] })),
    ...unclaimedEmails.map((email) => ({ emails: [email] })),
  ];
};

/** What the "Signed in as" cell shows for an account: the person's name, else the raw email. */
export const getAccountLabel = ({ person, emails }: SignedInAccount): string =>
  person?.name ?? emails[0] ?? '';

/** The emails behind an account: those the install used, else the person's own. */
export const getAccountEmails = ({ person, emails }: SignedInAccount): readonly string[] =>
  emails.length > 0 ? emails : person?.emails ?? [];

/**
 * The command inside a Claude Code tool shell, which wraps each Bash tool call as
 * `bash -c source <shell snapshot> && ... && eval '<command>' [< /dev/null] && pwd -P >| <cwd file>`.
 * Single quotes in the command are escaped as `'\''` or `'"'"'`, both seen on real data.
 */
export const getToolShellCommand = (commandLine: string | undefined): string | undefined => {
  if (!commandLine?.includes('shell-snapshots')) return undefined;
  const match = commandLine.match(/&& eval '((?:[^']|'\\''|'"'"')*)'/);
  return match?.[1].replace(/'\\''|'"'"'/g, "'");
};

/**
 * A command in the form both sides of a tool call match on. Claude Code drops a leading
 * `cd <working directory> &&` before it runs a command, so the tool call can carry one that the
 * process doesn't.
 */
export const normaliseToolCommand = (command: string | undefined): string | undefined =>
  command
    ?.trim()
    .replace(/^cd\s+(?:'[^']*'|"[^"]*"|\S+)\s*&&\s*/, '')
    .trim();
