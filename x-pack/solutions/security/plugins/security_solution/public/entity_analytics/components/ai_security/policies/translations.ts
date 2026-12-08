/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.policies';

export const POLICIES_TITLE = i18n.translate(`${ID}.title`, { defaultMessage: 'Policies' });
export const POLICIES_DESCRIPTION = i18n.translate(`${ID}.description`, {
  defaultMessage:
    'A policy is a Universal Alerting rule that reads the sources and raises a finding for each action it matches. Publishing changes the rule, and each change is a revision.',
});
export const DETECT_ONLY = i18n.translate(`${ID}.detectOnly`, { defaultMessage: 'Detect only' });
export const DETECT_ONLY_TOOLTIP = i18n.translate(`${ID}.detectOnlyTooltip`, {
  defaultMessage: 'A match raises a finding. It does not stop the action.',
});
export const SET_UP_TITLE = i18n.translate(`${ID}.setUpTitle`, {
  defaultMessage: 'No policies in this space yet',
});
export const SET_UP_BODY = i18n.translate(`${ID}.setUpBody`, {
  defaultMessage:
    'Set up creates the three policies as Universal Alerting rules, with the first approved values. They read the sources the page already shows.',
});
export const SET_UP_BUTTON = i18n.translate(`${ID}.setUpButton`, {
  defaultMessage: 'Set up policies',
});
export const LOAD_ERROR = i18n.translate(`${ID}.loadError`, {
  defaultMessage:
    "Couldn't read the policies. Universal Alerting may not be available in this space.",
});
export const POLICY_ON = i18n.translate(`${ID}.on`, { defaultMessage: 'On' });
export const POLICY_OFF = i18n.translate(`${ID}.off`, { defaultMessage: 'Off' });
export const REVISION = (version: number) =>
  i18n.translate(`${ID}.revision`, { defaultMessage: 'Revision {version}', values: { version } });
export const REVISION_NOTE = i18n.translate(`${ID}.revisionNote`, {
  defaultMessage:
    "The revision is the rule's version, which also rises when the policy is turned on or off.",
});
export const LAST_RAN = (when: string) =>
  i18n.translate(`${ID}.lastRan`, { defaultMessage: 'Last ran {when}', values: { when } });
export const NEVER_RAN = i18n.translate(`${ID}.neverRan`, { defaultMessage: 'Has not run yet' });
export const FINDINGS_COUNT = (count: number) =>
  i18n.translate(`${ID}.findingsCount`, {
    defaultMessage: '{count, plural, one {# finding} other {# findings}}',
    values: { count },
  });
export const COULD_NOT_EVALUATE = (count: number) =>
  i18n.translate(`${ID}.couldNotEvaluate`, {
    defaultMessage:
      "{count, plural, one {# record it couldn't evaluate} other {# records it couldn't evaluate}}",
    values: { count },
  });
export const COULD_NOT_EVALUATE_WHY = i18n.translate(`${ID}.couldNotEvaluateWhy`, {
  defaultMessage:
    'A record with no usable account email, tool name, machine, connector action or MCP server cannot be judged. The engine records nothing for it, so this count comes from reading the source.',
});
export const SOURCES_LABEL = i18n.translate(`${ID}.sourcesLabel`, { defaultMessage: 'Sources' });
export const SOURCE_NAME = (source: string) =>
  source === 'claude_code'
    ? i18n.translate(`${ID}.sourceClaudeCode`, { defaultMessage: 'Claude Code' })
    : source === 'chatgpt_enterprise'
    ? i18n.translate(`${ID}.sourceChatGptEnterprise`, { defaultMessage: 'ChatGPT Enterprise' })
    : i18n.translate(`${ID}.sourceEndpoint`, { defaultMessage: 'Elastic Defend' });
export const NOT_IN_RISK_SCORE = i18n.translate(`${ID}.notInRiskScore`, {
  defaultMessage: 'Not in risk score',
});
export const NOT_IN_RISK_SCORE_WHY = i18n.translate(`${ID}.notInRiskScoreWhy`, {
  defaultMessage:
    'This finding is not among the inputs of the latest risk score of the account or machine it names. A score counts policy findings only where the space turns on Score AI policy findings.',
});
export const EDIT_VALUES = i18n.translate(`${ID}.editValues`, {
  defaultMessage: 'Approved values',
});
export const VALUES_PLACEHOLDER_DOMAIN = i18n.translate(`${ID}.valuesPlaceholderDomain`, {
  defaultMessage: 'Type a domain such as example.org and press Enter',
});
export const VALUES_PLACEHOLDER_TOOL = i18n.translate(`${ID}.valuesPlaceholderTool`, {
  defaultMessage: 'Type a tool name such as cursor and press Enter',
});
export const VALUES_PLACEHOLDER_HOST = i18n.translate(`${ID}.valuesPlaceholderHost`, {
  defaultMessage: 'Type a machine name such as ci-build-01 and press Enter',
});
export const VALUES_PLACEHOLDER_CONNECTOR_ACTION = i18n.translate(
  `${ID}.valuesPlaceholderConnectorAction`,
  { defaultMessage: 'Type a connector and action such as jira:read and press Enter' }
);
export const VALUES_PLACEHOLDER_MCP_SERVER = i18n.translate(`${ID}.valuesPlaceholderMcpServer`, {
  defaultMessage: 'Type an MCP server name such as github and press Enter',
});
/** The hint a policy's approved values field shows, by the kind of value. */
export const VALUES_PLACEHOLDER: Readonly<
  Record<'domain' | 'tool' | 'host' | 'connector_action' | 'mcp_server', string>
> = {
  domain: VALUES_PLACEHOLDER_DOMAIN,
  tool: VALUES_PLACEHOLDER_TOOL,
  host: VALUES_PLACEHOLDER_HOST,
  connector_action: VALUES_PLACEHOLDER_CONNECTOR_ACTION,
  mcp_server: VALUES_PLACEHOLDER_MCP_SERVER,
};
export const PREVIEW_BUTTON = i18n.translate(`${ID}.previewButton`, { defaultMessage: 'Preview' });
export const PUBLISH_BUTTON = i18n.translate(`${ID}.publishButton`, { defaultMessage: 'Publish' });
export const UNCHANGED = i18n.translate(`${ID}.unchanged`, {
  defaultMessage: 'The values match the published revision.',
});
export const PREVIEW_WINDOW = i18n.translate(`${ID}.previewWindow`, {
  defaultMessage: 'Over the last 7 days, the window the rule reads. Each action counts once.',
});
export const PREVIEW_TRUNCATED = i18n.translate(`${ID}.previewTruncated`, {
  defaultMessage: 'The preview reached its read cap, so these counts may be short.',
});
export const EVALUATION_LABEL = (evaluation: string) =>
  evaluation === 'match'
    ? i18n.translate(`${ID}.evalMatch`, { defaultMessage: 'Would match' })
    : evaluation === 'approved'
    ? i18n.translate(`${ID}.evalApproved`, { defaultMessage: 'Approved' })
    : i18n.translate(`${ID}.evalCannot`, { defaultMessage: "Couldn't evaluate" });
export const NO_FINDINGS = i18n.translate(`${ID}.noFindings`, {
  defaultMessage: 'No findings under this policy yet.',
});
export const FINDINGS_TITLE = i18n.translate(`${ID}.findingsTitle`, { defaultMessage: 'Findings' });
export const CONVERSATION = (id: string, count: number) =>
  i18n.translate(`${ID}.conversation`, {
    defaultMessage: 'Conversation {id} · {count, plural, one {# tool call} other {# tool calls}}',
    values: { id, count },
  });
export const RUN = (id: string, count: number) =>
  i18n.translate(`${ID}.run`, {
    defaultMessage: 'Run {id} · {count, plural, one {# connector call} other {# connector calls}}',
    values: { id, count },
  });
export const LAUNCH = i18n.translate(`${ID}.launch`, { defaultMessage: 'Launch' });
export const CONNECTOR_CALL = (connector: string) =>
  i18n.translate(`${ID}.connectorCall`, {
    defaultMessage: '{connector} call',
    values: { connector },
  });
export const TOOL_CALL = (name: string) =>
  i18n.translate(`${ID}.toolCall`, { defaultMessage: '{name} call', values: { name } });
export const OUTCOME_UNKNOWN = i18n.translate(`${ID}.outcomeUnknown`, {
  defaultMessage: 'Outcome not recorded',
});
export const THROUGH_ACCOUNT = (account: string) =>
  i18n.translate(`${ID}.throughAccount`, {
    defaultMessage: 'through {account}',
    values: { account },
  });
export const OPEN_FINDING = i18n.translate(`${ID}.openFinding`, { defaultMessage: 'Open' });
export const PUBLISHED = (version: number) =>
  i18n.translate(`${ID}.published`, {
    defaultMessage: 'Published as revision {version}.',
    values: { version },
  });

export const FLYOUT_TITLE = i18n.translate(`${ID}.flyoutTitle`, {
  defaultMessage: 'Policy finding',
});
export const FLYOUT_ACTION = i18n.translate(`${ID}.flyoutAction`, { defaultMessage: 'The action' });
export const FLYOUT_REVISION = i18n.translate(`${ID}.flyoutRevision`, {
  defaultMessage: 'The policy revision that raised it',
});
export const FLYOUT_MATCH_REVISION = (version: number) =>
  i18n.translate(`${ID}.flyoutMatchRevision`, {
    defaultMessage: 'Latest match at revision {version}',
    values: { version },
  });
export const FLYOUT_RECORD_MISSING = i18n.translate(`${ID}.flyoutRecordMissing`, {
  defaultMessage: 'The source record is no longer there, or you cannot read it.',
});
export const FLYOUT_SNAPSHOT_MISSING = i18n.translate(`${ID}.flyoutSnapshotMissing`, {
  defaultMessage: "The engine's change history has no record of this revision.",
});
export const FLYOUT_SEEN_MORE = (evaluations: number) =>
  i18n.translate(`${ID}.flyoutSeenMore`, {
    defaultMessage:
      'The engine recorded {evaluations, plural, one {# event} other {# events}} for this action. They are one finding.',
    values: { evaluations },
  });

export const REVISION_VALUES_TITLE = (revision: number, values: string, changed: string) =>
  i18n.translate(`${ID}.revisionValuesTitle`, {
    defaultMessage:
      'Approved values at revision {revision}: {values}. That revision was published {changed}.',
    values: { revision, values, changed },
  });
export const REVISION_VALUES_MISSING = (revision: number) =>
  i18n.translate(`${ID}.revisionValuesMissing`, {
    defaultMessage: 'The engine holds no record of revision {revision}.',
    values: { revision },
  });
export const REVISION_IS_CURRENT = i18n.translate(`${ID}.revisionIsCurrent`, {
  defaultMessage: 'This is the current revision.',
});
export const NONE = i18n.translate(`${ID}.none`, { defaultMessage: 'none' });
export const IN_RISK_SCORE = i18n.translate(`${ID}.inRiskScore`, {
  defaultMessage: 'In latest risk score',
});
export const IN_RISK_SCORE_WHY = i18n.translate(`${ID}.inRiskScoreWhy`, {
  defaultMessage:
    'This finding is among the inputs of the latest risk score of the account or machine it names.',
});
export const NO_LONGER_MATCHES = i18n.translate(`${ID}.noLongerMatches`, {
  defaultMessage: 'No longer matches',
});
export const NO_LONGER_MATCHES_WHY = i18n.translate(`${ID}.noLongerMatchesWhy`, {
  defaultMessage:
    'The latest evaluation of the policy for this action did not match, so it is in no count or risk score. It stays here as the record of an earlier match.',
});
export const SEVERITY = (severity: string) =>
  i18n.translate(`${ID}.severity`, {
    defaultMessage: 'Severity: {severity}',
    values: { severity },
  });
export const SEVERITY_WHY = (score: number) =>
  i18n.translate(`${ID}.severityWhy`, {
    defaultMessage:
      'A finding of this policy carries a risk score of {score}, which Security gives this severity. It counts in an entity risk score only where the space turns on Score AI policy findings.',
    values: { score },
  });
export const OUTSIDE_SAVED_INPUTS = i18n.translate(`${ID}.outsideSavedInputs`, {
  defaultMessage: 'Not among the ten largest inputs',
});
export const OUTSIDE_SAVED_INPUTS_WHY = i18n.translate(`${ID}.outsideSavedInputsWhy`, {
  defaultMessage:
    'The risk score lists its ten largest inputs and scores from all of them. This finding still matches and is not among the ten, so it may have counted. A missing input does not mean no contribution.',
});
export const FINDINGS_NOW = (count: number) =>
  i18n.translate(`${ID}.findingsNow`, {
    defaultMessage: '{count, plural, one {# finding matches now} other {# findings match now}}',
    values: { count },
  });
export const FINDINGS_RECOVERED = (count: number) =>
  i18n.translate(`${ID}.findingsRecovered`, {
    defaultMessage: '{count} no longer {count, plural, one {matches} other {match}}',
    values: { count },
  });
export const REVISION_GROUP = (version: number, count: number) =>
  i18n.translate(`${ID}.revisionGroup`, {
    defaultMessage: 'Revision {version} · {count, plural, one {# finding} other {# findings}}',
    values: { version, count },
  });
export const MATCHES_NOW = i18n.translate(`${ID}.matchesNow`, { defaultMessage: 'Matches now' });
export const LATEST_RUN = i18n.translate(`${ID}.latestRun`, { defaultMessage: 'Latest run' });
export const OPEN_FINDING_ARIA = (title: string) =>
  i18n.translate(`${ID}.openFindingAria`, { defaultMessage: 'Open {title}', values: { title } });
export const IN_RISK_SCORE_WITH = (contribution: number | undefined): string =>
  contribution === undefined
    ? IN_RISK_SCORE
    : i18n.translate(`${ID}.inRiskScoreWith`, {
        defaultMessage: 'In latest risk score, +{score}',
        values: { score: contribution.toFixed(2) },
      });
export const NOT_IN_SCORE_INPUTS = i18n.translate(`${ID}.notInScoreInputs`, {
  defaultMessage: 'Not in the score’s returned inputs',
});
export const CONTRIBUTION_IN_LATEST_SCORE = (score: number) =>
  i18n.translate(`${ID}.contributionInLatestScore`, {
    defaultMessage: '+{score} in latest score',
    values: { score: score.toFixed(2) },
  });

export const REVISIONS_TITLE = i18n.translate(`${ID}.revisionsTitle`, {
  defaultMessage: 'Revisions',
});
export const REVISION_DATE = (revision: number, date: string) =>
  i18n.translate(`${ID}.revisionDate`, {
    defaultMessage: 'Revision {revision} · {date}',
    values: { revision, date },
  });
export const REVISIONS_LOAD_ERROR = i18n.translate(`${ID}.revisionsLoadError`, {
  defaultMessage: "Couldn't read the revision history.",
});
export const PREVIEW_ERROR = i18n.translate(`${ID}.previewError`, {
  defaultMessage: "Couldn't preview these values.",
});
export const PUBLISH_ERROR = i18n.translate(`${ID}.publishError`, {
  defaultMessage: "Couldn't publish these values.",
});
export const FINDINGS_LOAD_ERROR = i18n.translate(`${ID}.findingsLoadError`, {
  defaultMessage: "Couldn't read the policy findings.",
});

export const OWASP_LABEL = i18n.translate(`${ID}.owaspLabel`, { defaultMessage: 'OWASP' });
export const OWASP_LIST_NAME = i18n.translate(`${ID}.owaspListName`, {
  defaultMessage: 'OWASP Top 10 for Agentic Applications (2026)',
});
export const OWASP_TITLE = (id: string) => {
  switch (id) {
    case 'ASI02':
      return i18n.translate(`${ID}.owaspAsi02`, { defaultMessage: 'Tool Misuse and Exploitation' });
    case 'ASI04':
      return i18n.translate(`${ID}.owaspAsi04`, {
        defaultMessage: 'Agentic Supply Chain Vulnerabilities',
      });
    case 'ASI05':
      return i18n.translate(`${ID}.owaspAsi05`, { defaultMessage: 'Unexpected Code Execution' });
    case 'ASI09':
      return i18n.translate(`${ID}.owaspAsi09`, {
        defaultMessage: 'Human-Agent Trust Exploitation',
      });
    default:
      return id;
  }
};
