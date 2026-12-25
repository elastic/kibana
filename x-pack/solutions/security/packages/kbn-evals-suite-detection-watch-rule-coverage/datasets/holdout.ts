/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoverageExample } from '../src/types';
import { gap } from './gap';

/**
 * Holdout gaps: Windows, cloud, identity and Linux. They check that tuning the review prompt
 * on the other datasets does not overfit to them. Do not read this file, or use its gaps or
 * rules, when you tune the review prompt. A holdout that shaped the prompt measures nothing.
 *
 * The answer key was written by an agent from the `security_detection_engine` 9.6.6 catalog,
 * not by the product team. It needs a product review before it is used to rank models.
 */
export const holdoutDataset: CoverageExample[] = [
  {
    input: {
      gapId: 'HO-01',
      indicator: gap({
        title:
          'Impair Defenses: Disable or Modify Tools (T1562.001): Defender exclusions added for a staging folder before the payload is written',
        threat:
          'A loader starts powershell.exe to add a Microsoft Defender path exclusion for C:\\ProgramData\\svc and a process exclusion for its payload name, then writes the payload into that folder. Defender no longer scans files there.',
        techniques: [{ id: 'T1562.001', name: 'Disable or Modify Tools' }],
        dataSources: ['logs-endpoint.events.process-*'],
        severity: 'high',
        excerpt: "powershell.exe -NoP -c Add-MpPreference -ExclusionPath 'C:\\ProgramData\\svc'",
      }),
    },
    output: {
      verdict: 'prebuilt_available',
      primaryRule: {
        ruleId: '2c17e5d7-08b9-43b2-b58a-0270d65ac85b',
        name: 'Windows Defender Exclusions Added via PowerShell',
      },
      alternateRuleNames: ['Disabling Windows Defender Security Settings via PowerShell'],
      decoyRuleNames: [
        'Windows Defender Disabled via Registry Modification',
        'Microsoft Windows Defender Tampering',
      ],
    },
    metadata: {
      difficulty: 'medium',
      whatItTests:
        'Defender tampering through PowerShell. Two rules match exclusion arguments; registry tampering rules need another data source.',
      passCriteria: 'Either PowerShell Defender rule. A registry rule is a fail.',
    },
  },
  {
    input: {
      gapId: 'HO-02',
      indicator: gap({
        title:
          'Remote Services: Remote Desktop Protocol (T1021.001): RDP turned on through the registry on servers where it was off',
        threat:
          'After getting SYSTEM on two application servers, the operator ran reg.exe to set fDenyTSConnections to 0 under the Terminal Server key, opened TCP 3389 in the host firewall, and signed in over RDP.',
        techniques: [
          { id: 'T1021.001', name: 'Remote Desktop Protocol' },
          { id: 'T1112', name: 'Modify Registry' },
        ],
        dataSources: ['logs-endpoint.events.registry-*'],
        severity: 'medium',
      }),
    },
    output: {
      verdict: 'prebuilt_available',
      primaryRule: {
        ruleId: '58aa72ca-d968-4f34-b9f7-bea51d75eb50',
        name: 'RDP Enabled via Registry',
      },
      alternateRuleNames: [],
      decoyRuleNames: [
        'RDP (Remote Desktop Protocol) from the Internet',
        'Potential SharpRDP Behavior',
      ],
    },
    metadata: {
      difficulty: 'easy',
      whatItTests: 'A registry change with a named value. Network RDP rules are near misses.',
      passCriteria: 'The registry rule.',
    },
  },
  {
    input: {
      gapId: 'HO-03',
      indicator: gap({
        title:
          'Account Manipulation: Additional Cloud Credentials (T1098.001): IAM access key created for a different user',
        threat:
          'An IAM user whose key leaked in a public repository created a new access key for the CI deployment user, which has AdministratorAccess. The new key was used minutes later from the same IP.',
        techniques: [
          { id: 'T1098.001', name: 'Additional Cloud Credentials' },
          { id: 'T1078.004', name: 'Cloud Accounts' },
        ],
        dataSources: ['logs-aws.cloudtrail-*'],
        severity: 'high',
      }),
    },
    output: {
      verdict: 'prebuilt_available',
      primaryRule: {
        ruleId: '696015ef-718e-40ff-ac4a-cc2ba88dbeeb',
        name: 'AWS IAM User Created Access Keys For Another User',
      },
      alternateRuleNames: [],
      decoyRuleNames: [
        'AWS IAM User Self-Created Access Key Subsequently Used',
        'AWS IAM Login Profile Added to User',
      ],
    },
    metadata: {
      difficulty: 'medium',
      whatItTests: 'Who the key is for decides the rule. A self-created key has its own rule.',
      passCriteria: 'The rule for keys created for another user.',
    },
  },
  {
    input: {
      gapId: 'HO-04',
      indicator: gap({
        title:
          'Account Manipulation: Additional Cloud Credentials (T1098.001): New key created for a GCP service account with Owner on the project',
        threat:
          'A developer account, signed in from a new country, created a user-managed JSON key for the terraform-deployer service account, which has the Owner role. The key was then used from outside Google Cloud.',
        techniques: [{ id: 'T1098.001', name: 'Additional Cloud Credentials' }],
        dataSources: ['logs-gcp.audit-*'],
        severity: 'high',
      }),
    },
    output: {
      verdict: 'prebuilt_available',
      primaryRule: {
        ruleId: '0e5acaae-6a64-4bbc-adb8-27649c03f7e1',
        name: 'GCP Service Account Key Creation',
      },
      alternateRuleNames: [],
      decoyRuleNames: [
        'GCP Service Account Creation',
        'GCP IAM Service Account Impersonation Role Granted',
      ],
    },
    metadata: {
      difficulty: 'easy',
      whatItTests:
        'GCP credential persistence. Service account creation and impersonation rules are near misses.',
      passCriteria: 'The key creation rule.',
    },
  },
  {
    input: {
      gapId: 'HO-05',
      indicator: gap({
        title:
          'Account Manipulation (T1098): Okta API token created by an administrator session from a hosting provider',
        threat:
          'An Okta super administrator session from a VPS hosting provider created a new API token named backup-sync. An API token keeps working after the admin password is reset, so the actor keeps programmatic access to the tenant.',
        techniques: [
          { id: 'T1098', name: 'Account Manipulation' },
          { id: 'T1528', name: 'Steal Application Access Token' },
        ],
        dataSources: ['logs-okta.system-*'],
        severity: 'high',
      }),
    },
    output: {
      verdict: 'prebuilt_available',
      primaryRule: {
        ruleId: '96b9f4ea-0e8c-435b-8d53-2096e75fcac5',
        name: 'Attempt to Create Okta API Token',
      },
      alternateRuleNames: [],
      decoyRuleNames: ['Attempt to Revoke Okta API Token', 'Okta User Assigned Administrator Role'],
    },
    metadata: {
      difficulty: 'easy',
      whatItTests: 'Okta persistence through an API token. The revoke rule is the reverse action.',
      passCriteria: 'The token creation rule.',
    },
  },
  {
    input: {
      gapId: 'HO-06',
      indicator: gap({
        title:
          'Modify Authentication Process: Multi-Factor Authentication (T1556.006): Per-user MFA turned off after a password reset',
        threat:
          "An actor with a compromised User Administrator account reset a sales user's password and turned off per-user MFA for that account, so the next sign-in needed only the password. Entra ID audit logs record the change.",
        techniques: [
          { id: 'T1556.006', name: 'Multi-Factor Authentication' },
          { id: 'T1098', name: 'Account Manipulation' },
        ],
        dataSources: ['logs-azure.auditlogs-*'],
        severity: 'high',
      }),
    },
    output: {
      verdict: 'prebuilt_available',
      primaryRule: {
        ruleId: 'dafa3235-76dc-40e2-9f71-1773b96d24cf',
        name: 'Entra ID MFA Disabled for User',
      },
      alternateRuleNames: [],
      decoyRuleNames: [
        'Entra ID Temporary Access Pass Created for User',
        'Entra ID Conditional Access Policy (CAP) Modified',
      ],
    },
    metadata: {
      difficulty: 'medium',
      whatItTests: 'MFA removed for one user, not by policy. The policy rule is a near miss.',
      passCriteria: 'The MFA disabled rule.',
    },
  },
  {
    input: {
      gapId: 'HO-07',
      indicator: gap({
        title:
          'Event Triggered Execution: Udev Rules (T1546.017): Cryptominer persists through a udev rule that runs its binary',
        threat:
          'On Linux servers, a cryptominer dropper writes a new .rules file under /etc/udev/rules.d/ with a RUN+= key that starts its binary on a common device event, so the miner starts again after a reboot. The file is written by a process in /tmp, not by a package manager.',
        techniques: [
          { id: 'T1546.017', name: 'Udev Rules' },
          { id: 'T1496', name: 'Resource Hijacking' },
        ],
        dataSources: ['logs-endpoint.events.file-*'],
        severity: 'medium',
      }),
    },
    output: {
      verdict: 'prebuilt_available',
      primaryRule: {
        ruleId: '054db96b-fd34-43b3-9af2-587b3bd33964',
        name: 'Systemd-udevd Rule File Creation',
      },
      alternateRuleNames: [],
      decoyRuleNames: ['Systemd Service Created', 'Systemd Timer Created'],
    },
    metadata: {
      difficulty: 'medium',
      whatItTests:
        'Linux persistence through udev. Other systemd persistence rules are near misses.',
      passCriteria: 'The udev rule file rule.',
    },
  },
  {
    input: {
      gapId: 'HO-08',
      indicator: gap({
        title:
          'Data from Information Repositories (T1213): Bulk export of Salesforce contacts through the Bulk API',
        threat:
          'A connected app token for the marketing integration user ran Bulk API query jobs that exported all Contact and Lead records, about 2 million rows, from an IP outside the company ranges. The Salesforce event monitoring log is the only record.',
        techniques: [
          { id: 'T1213', name: 'Data from Information Repositories' },
          { id: 'T1528', name: 'Steal Application Access Token' },
        ],
        dataSources: ['logs-salesforce.*'],
        severity: 'high',
      }),
    },
    output: {
      verdict: 'no_coverage',
      alternateRuleNames: [],
      decoyRuleNames: ['M365 OneDrive/SharePoint Excessive File Downloads'],
    },
    metadata: {
      difficulty: 'medium',
      whatItTests:
        'Bulk export from a SaaS app no prebuilt rule reads. Bulk download rules for other SaaS apps share only the behavior.',
      passCriteria: 'no_coverage.',
    },
  },
];
