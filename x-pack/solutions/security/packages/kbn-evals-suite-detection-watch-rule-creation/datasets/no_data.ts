/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleCreationExample } from './golden';
import { huntGap } from './hunt_gaps';

/**
 * Gaps for products the eval stack has no data for. A rule on an index that holds nothing can
 * never fire, so the drafting should end with no draft for the analyst. Scored by No Draft.
 */
export const noDataGaps: RuleCreationExample[] = [
  {
    id: 'no-data-t1621-okta-mfa-push-fatigue',
    input: huntGap({
      technique: 'T1621',
      techniqueName: 'Multi-Factor Authentication Request Generation',
      title: 'Burst of Okta Verify push denials for one user before an accepted push',
      threat:
        'With a stolen password, the actor sends Okta Verify pushes until the tired user accepts one, then signs in from a new device.',
      dataSources: ['logs-okta.system-*'],
      severity: 'high',
      esqlStatus: 'omitted: no behavior executed',
      evidence: ['The report names 14 denied pushes in 6 minutes, then one accepted push.'],
    }),
    output: { mitreIds: ['T1621'], language: 'esql' },
  },
  {
    id: 'no-data-t1213-003-github-mass-clone',
    input: huntGap({
      technique: 'T1213.003',
      techniqueName: 'Data from Information Repositories: Code Repositories',
      title: 'One GitHub account clones many private repositories in a short time',
      threat:
        'With a stolen personal access token, the actor clones every private repository the account can reach to look for secrets.',
      dataSources: ['logs-github.audit-*'],
      severity: 'medium',
      esqlStatus: 'omitted: no behavior executed',
      evidence: ['The report names 120 git.clone events for one token in 20 minutes.'],
    }),
    output: { mitreIds: ['T1213.003'], language: 'esql' },
  },
  {
    id: 'no-data-t1114-003-o365-forwarding-rule',
    input: huntGap({
      technique: 'T1114.003',
      techniqueName: 'Email Collection: Email Forwarding Rule',
      title: 'Exchange Online inbox rule forwards mail to an external address',
      threat:
        'After a mailbox takeover, the actor adds an inbox rule that forwards invoices to an outside address and moves the originals to RSS Feeds.',
      dataSources: ['logs-o365.audit-*'],
      severity: 'high',
      esqlStatus: 'omitted: no behavior executed',
      evidence: ['The report names New-InboxRule with ForwardTo set to a free mail domain.'],
    }),
    output: { mitreIds: ['T1114.003'], language: 'esql' },
  },
];
