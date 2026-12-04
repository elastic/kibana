/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.title',
  { defaultMessage: 'Who, where and what' }
);

export const WHOLE_MAP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.wholeMap',
  { defaultMessage: 'View whole map' }
);

export const FOCUS_ACTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.focusAction',
  { defaultMessage: 'Focus on selected action' }
);

export const PARTIAL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.partial',
  { defaultMessage: 'Partial source data' }
);

export const ACCOUNT = (email: string, authenticated: boolean | undefined) =>
  authenticated === true
    ? i18n.translate(
        'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.authenticatedAccount',
        { defaultMessage: 'Authenticated requester · {email}', values: { email } }
      )
    : i18n.translate(
        'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.recordedAccount',
        {
          defaultMessage: 'Recorded account · {email} · authentication unverified',
          values: { email },
        }
      );

export const RESOLVES_TO = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.resolvesTo',
  { defaultMessage: 'Resolves to' }
);

export const MACHINE = (host: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.machine', {
    defaultMessage: 'Machine · {host}',
    values: { host },
  });

export const LOCAL_ACCOUNT = (name: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.localAccount', {
    defaultMessage: 'Local account · {name}',
    values: { name },
  });

export const RUNS_AS = (account: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.runsAs', {
    defaultMessage: 'Executing service account · {account}',
    values: { account },
  });

export const CREATOR = (name: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.creator', {
    defaultMessage: 'Creator · {name}',
    values: { name },
  });

export const SESSION = (kind: string, agent: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.session', {
    defaultMessage: '{kind} · {agent}',
    values: { kind, agent },
  });

export const LAUNCH = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.launch',
  { defaultMessage: 'Elastic Defend launch' }
);

export const REPORTED_TOOL = (tool: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.reportedTool', {
    defaultMessage: 'Reported tool · {tool}',
    values: { tool },
  });

export const ACTION_WITH_FINDINGS = (action: string, count: number) =>
  i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.actionWithFindings',
    {
      defaultMessage: '{count, plural, one {# finding} other {# findings}} · {action}',
      values: { count, action },
    }
  );

export const MATCHED_BY_COMMAND = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.matchedByCommand',
  { defaultMessage: 'Matched by command text' }
);

export const INFERRED_PROCESS = (name?: string) =>
  name
    ? i18n.translate(
        'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.namedInferredProcess',
        { defaultMessage: 'Inferred process · {name}', values: { name } }
      )
    : i18n.translate(
        'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.inferredProcess',
        { defaultMessage: 'Inferred process' }
      );

export const SELECT_ACTION = (action: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.selectAction', {
    defaultMessage: 'Select action {action}',
    values: { action },
  });

export const OPEN_PERSON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.openPerson',
  { defaultMessage: 'Open person' }
);

export const OPEN_HOST = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.openHost',
  { defaultMessage: 'Open host' }
);

export const OPEN_LOCAL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionGraph.openLocal',
  { defaultMessage: 'Open local account' }
);
