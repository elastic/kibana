/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const RECORDED_ACCOUNT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.recordedAccount',
  { defaultMessage: 'Recorded account' }
);
export const AUTHENTICATED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.authenticated',
  { defaultMessage: 'Authenticated requester' }
);
export const AUTHENTICATION_UNVERIFIED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.authenticationUnverified',
  { defaultMessage: 'Authentication unverified' }
);
export const RESOLVED_PERSON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.resolvedPerson',
  { defaultMessage: 'Resolved user' }
);
export const UNRESOLVED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.unresolved',
  { defaultMessage: 'Unresolved' }
);
export const HOST = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.host',
  { defaultMessage: 'Host' }
);
export const LOCAL_ACCOUNT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.localAccount',
  { defaultMessage: 'Local account' }
);
export const NOT_RECORDED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.notRecorded',
  { defaultMessage: 'Not recorded' }
);
export const UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.unavailable',
  { defaultMessage: 'Unavailable' }
);
export const ALERT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.alert',
  { defaultMessage: 'Security alert' }
);
export const ALERT_RECORD_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.alertRecordUnavailable',
  { defaultMessage: 'Alert record unavailable' }
);
export const OPEN_ALERT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.openAlert',
  { defaultMessage: 'Open alert' }
);
export const VIEW_RULE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.viewRule',
  { defaultMessage: 'View rule' }
);
export const OPEN_FINDING = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.openFinding',
  { defaultMessage: 'Open finding' }
);
export const VIEW_CURRENT_POLICY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.viewCurrentPolicy',
  { defaultMessage: 'Edit current policy' }
);
export const POLICY_FINDING = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.policyFinding',
  { defaultMessage: 'Policy finding' }
);
export const REVISION_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.revisionUnavailable',
  { defaultMessage: 'Revision unavailable' }
);
export const ACTION_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.actionUnavailable',
  { defaultMessage: 'The related action could not be confirmed' }
);
export const FINDING_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.findingUnavailable',
  { defaultMessage: 'Finding record unavailable' }
);
export const ACTIONS_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.actionsUnavailable',
  { defaultMessage: 'Activity could not be loaded' }
);
export const NO_ACTIONS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.noActions',
  { defaultMessage: 'No actions recorded' }
);
export const PARTIAL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.partial',
  { defaultMessage: 'Some source records could not be read. Results and counts may be incomplete.' }
);
export const MAP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.map',
  { defaultMessage: 'Session map' }
);
export const BACK = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.back',
  { defaultMessage: 'Back to conversation' }
);
export const EXIT_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.exitUnavailable',
  { defaultMessage: 'Unavailable' }
);
export const EXIT_NOT_RECORDED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.exitNotRecorded',
  { defaultMessage: 'Exit code not recorded' }
);
export const VIEW_REVISION = (revision: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.conversation.viewRevision', {
    defaultMessage: 'View revision {revision}',
    values: { revision },
  });
export const HEADLESS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.headless',
  { defaultMessage: 'Headless' }
);
export const PROMPTS_OFF = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.promptsOff',
  { defaultMessage: 'Permission prompts off' }
);
export const EVALUATED_REVISION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.evaluatedRevision',
  { defaultMessage: 'Evaluated revision' }
);
export const VIEW_FIRST_MATCH_REVISION = (revision: number) =>
  i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.viewFirstMatchRevision',
    {
      defaultMessage: 'View first-match revision {revision}',
      values: { revision },
    }
  );
export const ALERT_CREATED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.alertCreated',
  { defaultMessage: 'Alert created' }
);
export const MATCHED_PROCESS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.matchedProcess',
  { defaultMessage: 'Process matched to the call by command text' }
);
export const ALERT_ON_ACTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.alertOnAction',
  { defaultMessage: 'Alert on this process' }
);
export const ACTIVITY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.activity',
  { defaultMessage: 'Conversation activity' }
);
export const NO_PROCESS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.noProcess',
  { defaultMessage: 'No process recorded' }
);
export const NONE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.none',
  { defaultMessage: 'None' }
);
export const REQUESTED_COMMAND = (command: string) =>
  i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.requestedCommand',
    {
      defaultMessage: 'Requested {command}',
      values: { command },
    }
  );
export const RAN_COMMAND = (command: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.conversation.ranCommand', {
    defaultMessage: 'Ran {command}',
    values: { command },
  });
export const VIEWS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.conversation.views',
  { defaultMessage: 'Conversation views' }
);

export const RUN_FAILED = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.runFailed',
  { defaultMessage: 'This run failed' }
);

export const AGENT = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.agent',
  { defaultMessage: 'Agent' }
);
export const AGENT_OPEN = (name: string) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.agentOpen', {
    defaultMessage: 'Open {name}, the agent this conversation belongs to',
    values: { name },
  });

export const RULE_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.ruleLabel',
  { defaultMessage: 'Rule:' }
);

export const AGENT_POSITION = (position: number, units: string) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.agentPosition', {
    defaultMessage: '{position} of {units}',
    values: { position, units },
  });
export const AGENT_EVIDENCE_COUNT = (withEvidence: number, hereHasEvidence: boolean) =>
  withEvidence === 0
    ? i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.agentNone', {
        defaultMessage: 'none with an alert or finding',
      })
    : withEvidence === 1 && hereHasEvidence
      ? i18n.translate(
          'xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.agentOnly',
          {
            defaultMessage: 'the only one with an alert or finding',
          }
        )
      : i18n.translate(
          'xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.agentSome',
          {
            defaultMessage: '{count} with an alert or finding',
            values: { count: withEvidence },
          }
        );
export const AGENT_PARTIAL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.agentPartial',
  { defaultMessage: 'Counts may be incomplete.' }
);
export const PREVIOUS_SESSION = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.previousSession',
  { defaultMessage: 'Previous: the agent’s next newer session' }
);
export const NEXT_SESSION = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.conversation.nextSession',
  { defaultMessage: 'Next: the agent’s next older session' }
);

const CONV = 'xpack.securitySolution.entityAnalytics.aiSecurity.conversation';
export const CONVERSATION = i18n.translate(`${CONV}.conversationTab`, {
  defaultMessage: 'Conversation',
});
export const LAUNCH_TITLE = (tool: string) =>
  i18n.translate(`${CONV}.launchTitle`, { defaultMessage: '{tool} started', values: { tool } });
export const LAUNCH_HEADLESS_PROMPTS_OFF = i18n.translate(`${CONV}.launchHeadlessPromptsOff`, {
  defaultMessage: 'Headless, with permission prompts off',
});
export const LAUNCH_HEADLESS = i18n.translate(`${CONV}.launchHeadless`, {
  defaultMessage: 'Headless',
});
export const LAUNCH_PROMPTS_OFF = i18n.translate(`${CONV}.launchPromptsOff`, {
  defaultMessage: 'With permission prompts off',
});
export const PROMPT_TITLE = i18n.translate(`${CONV}.promptTitle`, { defaultMessage: 'Prompt' });
export const PROMPT_NOT_LOGGED = i18n.translate(`${CONV}.promptNotLogged`, {
  defaultMessage: 'Prompt submitted, text not logged',
});
export const SHOW_FULL_PROMPT = i18n.translate(`${CONV}.showFullPrompt`, {
  defaultMessage: 'Show the whole prompt',
});
export const HIDE_FULL_PROMPT = i18n.translate(`${CONV}.hideFullPrompt`, {
  defaultMessage: 'Show less',
});
export const STEP_COUNT = (count: number) =>
  i18n.translate(`${CONV}.stepCount`, {
    defaultMessage: '{count, plural, one {# step} other {# steps}}',
    values: { count },
  });
export const STEP_ALERTS = (count: number) =>
  i18n.translate(`${CONV}.stepAlerts`, {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });
export const STEP_FINDINGS = (count: number) =>
  i18n.translate(`${CONV}.stepFindings`, {
    defaultMessage: '{count, plural, one {# policy finding} other {# policy findings}}',
    values: { count },
  });
export const STEP_DETECTED = (what: string, onSteps: number) =>
  i18n.translate(`${CONV}.stepDetected`, {
    defaultMessage: '{what}, on {onSteps} of them',
    values: { what, onSteps },
  });
export const STEP_AND = (first: string, second: string) =>
  i18n.translate(`${CONV}.stepAnd`, {
    defaultMessage: '{first} and {second}',
    values: { first, second },
  });
export const SHOW_PROCESSES = (count: number) =>
  i18n.translate(`${CONV}.showProcesses`, {
    defaultMessage: 'Show {count, plural, one {# process} other {# processes}}',
    values: { count },
  });
export const HIDE_PROCESSES = i18n.translate(`${CONV}.hideProcesses`, {
  defaultMessage: 'Hide processes',
});
export const NOT_ON_A_STEP = i18n.translate(`${CONV}.notOnAStep`, {
  defaultMessage: 'Not on a step',
});
export const NOT_ON_A_STEP_WHY = i18n.translate(`${CONV}.notOnAStepWhy`, {
  defaultMessage: "These alerts are in this conversation, but the records can't say which step.",
});
export const KIND_ALERT = i18n.translate(`${CONV}.kindAlert`, { defaultMessage: 'Alert' });
export const KIND_FINDING = i18n.translate(`${CONV}.kindFinding`, {
  defaultMessage: 'Policy finding',
});
export const PROCESSES_MOSTLY = (count: number, name: string) =>
  i18n.translate(`${CONV}.processesMostly`, {
    defaultMessage: '{count} processes, mostly {name}.',
    values: { count, name },
  });
export const PROCESSES_COUNT = (count: number) =>
  i18n.translate(`${CONV}.processesCount`, {
    defaultMessage: '{count} processes.',
    values: { count },
  });
export const OPEN_STEP = (title: string) =>
  i18n.translate(`${CONV}.openStep`, {
    defaultMessage: 'Show the step: {title}',
    values: { title },
  });
export const PROMPT_RECORD = i18n.translate(`${CONV}.promptRecord`, { defaultMessage: 'Prompt' });
export const PERMISSION_RECORD = i18n.translate(`${CONV}.permissionRecord`, {
  defaultMessage: 'Permission change',
});
