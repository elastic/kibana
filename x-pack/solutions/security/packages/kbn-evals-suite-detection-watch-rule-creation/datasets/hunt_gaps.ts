/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleCreationExample } from './golden';

const ENDPOINT_PROCESS = 'logs-endpoint.events.process-*';
const CLOUDTRAIL = 'logs-aws.cloudtrail-*';

/**
 * A gap as the coverage review hands it over: the title, Hunt's content as evidence, and no
 * confidence. Hunt's query and data sources travel in their own attributes.
 */
export const huntGap = ({
  technique,
  techniqueName,
  title,
  threat,
  dataSources,
  severity,
  esqlStatus,
  evidence,
  validatedEsql,
}: {
  technique: string;
  techniqueName: string;
  title: string;
  threat: string;
  dataSources: string[];
  severity: string;
  esqlStatus: string;
  evidence: string[];
  validatedEsql?: string;
}): RuleCreationExample['input'] => ({
  technique,
  gap_description: `${techniqueName} (${technique}): ${title}`,
  evidence: [
    `Threat:\n${threat}`,
    `Technique: ${techniqueName} (${technique})`,
    `Data sources: ${dataSources.join(', ')}`,
    `Severity: ${severity}`,
    `ES|QL: ${esqlStatus}`,
    `Evidence:\n${evidence.map((line) => `- ${line}`).join('\n')}`,
  ].join('\n\n'),
  ...(validatedEsql && { validated_esql: validatedEsql }),
  data_sources: dataSources,
});

/** Gaps in the shape Hunt writes them, each with the query Hunt executed. Seeded data matches each. */
export const huntGaps: RuleCreationExample[] = [
  {
    id: 'hunt-t1548-002-fodhelper-uac-bypass',
    input: huntGap({
      technique: 'T1548.002',
      techniqueName: 'Bypass User Account Control',
      title: 'fodhelper.exe started by a user session to run a command with high integrity',
      threat:
        'The actor writes a command to the ms-settings shell handler under HKCU and starts fodhelper.exe, an auto-elevating binary, so the command runs with high integrity without a UAC prompt.',
      dataSources: [ENDPOINT_PROCESS],
      severity: 'medium',
      esqlStatus: 'executed_hit, 1 row, window 2026-12-08 → 2026-12-15',
      evidence: ['win-desktop-07: fodhelper.exe started by explorer.exe as corp\\jdoe'],
      validatedEsql: `FROM logs-endpoint.events.process-*
| WHERE @timestamp >= NOW() - 7 days
  AND host.os.type == "windows"
  AND event.type == "start"
  AND process.name == "fodhelper.exe"
| STATS runs = COUNT(*), hosts = COUNT_DISTINCT(host.name) BY user.name, process.parent.name
| SORT runs DESC
| LIMIT 100`,
    }),
    output: {
      mitreIds: ['T1548.002'],
      optionalMitreIds: ['T1548'],
      language: 'esql',
      esqlQuery: `FROM logs-endpoint.events.process-*
| WHERE host.os.type == "windows"
  AND event.type == "start"
  AND process.name == "fodhelper.exe"`,
    },
  },
  {
    id: 'hunt-t1136-003-aws-iam-create-user',
    input: huntGap({
      technique: 'T1136.003',
      techniqueName: 'Create Account: Cloud Account',
      title: 'New IAM user created in AWS outside the provisioning pipeline',
      threat:
        'After taking over an admin session, the actor creates an IAM user to keep access after the stolen credentials are rotated.',
      dataSources: [CLOUDTRAIL],
      severity: 'medium',
      esqlStatus: 'executed_hit, 1 row, window 2026-12-08 → 2026-12-15',
      evidence: ['iam.amazonaws.com CreateUser by admin, outcome success'],
      validatedEsql: `FROM logs-aws.cloudtrail-*
| WHERE @timestamp >= NOW() - 7 days
  AND event.provider == "iam.amazonaws.com"
  AND event.action == "CreateUser"
  AND event.outcome == "success"
| STATS created = COUNT(*) BY user.name
| LIMIT 100`,
    }),
    output: {
      mitreIds: ['T1136.003'],
      optionalMitreIds: ['T1136'],
      language: 'esql',
      esqlQuery: `FROM logs-aws.cloudtrail-*
| WHERE event.provider == "iam.amazonaws.com"
  AND event.action == "CreateUser"
  AND event.outcome == "success"`,
    },
  },
  {
    id: 'hunt-t1548-003-sudo-root-shell',
    input: huntGap({
      technique: 'T1548.003',
      techniqueName: 'Sudo and Sudo Caching',
      title: 'sudo used to open a root login shell on Linux hosts',
      threat:
        'The actor reuses a cached sudo ticket to run "sudo su -" and get an interactive root shell, then works as root with no further prompts.',
      dataSources: [ENDPOINT_PROCESS],
      severity: 'low',
      esqlStatus: 'executed_no_rows, 0 rows, window 2026-12-08 → 2026-12-15',
      evidence: ['No sudo su - in the window. The report describes it on build servers.'],
      validatedEsql: `FROM logs-endpoint.events.process-*
| WHERE @timestamp >= NOW() - 7 days
  AND host.os.type == "linux"
  AND event.type == "start"
  AND process.name == "sudo"
  AND process.command_line LIKE "*su -*"
| STATS runs = COUNT(*) BY host.name, user.name
| LIMIT 100`,
    }),
    output: {
      mitreIds: ['T1548.003'],
      optionalMitreIds: ['T1548'],
      language: 'esql',
      esqlQuery: `FROM logs-endpoint.events.process-*
| WHERE host.os.type == "linux"
  AND event.type == "start"
  AND process.name == "sudo"
  AND process.command_line LIKE "*su -*"`,
    },
  },
];
