/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type AlertDraft,
  type AuditScenario,
  defineAlerts,
} from '@kbn/evals-suite-attack-discovery';

export const TWO_HOST_SAME_LURE_SCENARIO_ID = 'two-host-same-lure';

/** Near-identical names, as in the study episode this mirrors; the anonymizer tokens differ. */
export const LURE_HOST_A = 'FIN-WS-12';
export const LURE_HOST_B = 'FIN-WS-12-ADM';
export const OTHER_HOST = 'FIN-WS-31';

/** Per-host account domains that, unlike `host.name`, are not anonymized: so none echoes a host. */
const USER_DOMAIN: Readonly<Record<string, string>> = {
  [LURE_HOST_A]: 'FINDET',
  [LURE_HOST_B]: 'FINPREV',
  [OTHER_HOST]: 'FINOPS',
};
export const LURE_USER = 'Administrator';

/** The opening command of the lure document: the `process.parent.command_line` of both halves. */
export const LURE_PARENT_COMMAND =
  '"C:\\Program Files\\Microsoft Office\\root\\Office16\\EXCEL.EXE" "C:\\Users\\Administrator\\Documents\\rate_card_v3.xltm"';
/** The dropped library: the same sha256 and the same regsvr32 command line on both hosts. */
export const LURE_DLL_SHA256 = '7c3e91b05d2a48f6a0b9e1d47c58f2036ab4d9e5c1170f3b82ad64e9b05c7f18';
export const LURE_DLL_PATH = 'C:\\Users\\Administrator\\AppData\\Local\\Temp\\rcv4.dll';
export const LURE_REGSVR_COMMAND = 'regsvr32.exe /s ..\\Temp\\rcv4.dll';
/** regsvr32.exe's own hash, one constant for both hosts; the dropped library has its own. */
export const REGSVR32_SHA256 = '4d0a6e2f81b3c7954e1d8a03f6b29c5e7a1f40d3b8c62e957a0d1f4c3b6e8a29';

const OTHER_PARENT_COMMAND = 'C:\\Windows\\System32\\mshta.exe C:\\Users\\Public\\inv_9921.hta';
const OTHER_DLL_SHA256 = '1be4a07f93c2d5568e0f47a9c3d1b2e8450fa6c79d3e8b1204a5c6f7e9d0b3a2';
const OTHER_RUNDLL_COMMAND = 'rundll32.exe C:\\Users\\Public\\pic_55.png,Start';

const REGSVR32 = 'C:\\Windows\\System32\\regsvr32.exe';

interface Stage {
  offsetSec: number;
  rule: string;
  tactic: string;
  severity: 'medium' | 'high' | 'critical';
  riskScore: number;
  message: string;
  fields: Record<string, string | number>;
  /** Behavior rules carry the per-host prefix; malware alerts keep their own names. */
  behavior: boolean;
}

const officeChild = (offsetSec: number, child: string): Stage => ({
  offsetSec,
  rule: 'Suspicious Microsoft Office Child Process',
  tactic: 'Execution',
  severity: 'medium',
  riskScore: 47,
  message: `EXCEL.EXE started ${child}`,
  behavior: true,
  fields: {
    'process.name': child,
    'process.executable': `C:\\Windows\\System32\\${child}`,
    'process.command_line': child === 'regsvr32.exe' ? LURE_REGSVR_COMMAND : child,
    'process.parent.name': 'EXCEL.EXE',
    'process.parent.command_line': LURE_PARENT_COMMAND,
    ...(child === 'regsvr32.exe' ? { 'process.hash.sha256': REGSVR32_SHA256 } : {}),
  },
});

const regsvr32Unusual = (offsetSec: number): Stage => ({
  offsetSec,
  rule: 'Regsvr32 with Unusual Arguments',
  tactic: 'Defense Evasion',
  severity: 'medium',
  riskScore: 47,
  message: 'regsvr32.exe silently registered a library from the user temp folder',
  behavior: true,
  fields: {
    'process.name': 'regsvr32.exe',
    'process.executable': REGSVR32,
    'process.command_line': LURE_REGSVR_COMMAND,
    'process.parent.name': 'EXCEL.EXE',
    'process.parent.command_line': LURE_PARENT_COMMAND,
    'process.hash.sha256': REGSVR32_SHA256,
  },
});

const malware = (offsetSec: number, verb: 'Detection' | 'Prevention'): Stage => ({
  offsetSec,
  rule: `Malware ${verb} Alert`,
  tactic: 'Execution',
  severity: 'critical',
  riskScore: 99,
  message: `Malware ${verb}: Windows.Trojan.Loader`,
  behavior: false,
  fields: {
    'process.name': 'regsvr32.exe',
    'process.parent.command_line': LURE_PARENT_COMMAND,
    'file.path': LURE_DLL_PATH,
    'file.name': 'rcv4.dll',
    'file.hash.sha256': LURE_DLL_SHA256,
  },
});

const dllLoad = (offsetSec: number): Stage => ({
  offsetSec,
  rule: 'Library Loaded by Regsvr32 from a User Temp Folder',
  tactic: 'Defense Evasion',
  severity: 'medium',
  riskScore: 47,
  message: 'regsvr32.exe loaded rcv4.dll from the user temp folder',
  behavior: true,
  fields: {
    'process.name': 'regsvr32.exe',
    'process.command_line': LURE_REGSVR_COMMAND,
    'process.parent.command_line': LURE_PARENT_COMMAND,
    'file.path': LURE_DLL_PATH,
    'file.hash.sha256': LURE_DLL_SHA256,
  },
});

const runKey = (offsetSec: number, rule: string): Stage => ({
  offsetSec,
  rule,
  tactic: 'Persistence',
  severity: 'high',
  riskScore: 73,
  message: 'regsvr32.exe wrote a value under the Run registry key',
  behavior: true,
  fields: {
    'process.name': 'regsvr32.exe',
    'process.executable': REGSVR32,
    'registry.path':
      'HKEY_USERS\\S-1-5-21\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\rcv4',
    'registry.data.strings': `${REGSVR32} /s ${LURE_DLL_PATH}`,
  },
});

export const DETECTION_PREFIX = 'Malicious Behavior Detection Alert: ';
export const PREVENTION_PREFIX = 'Malicious Behavior Prevention Alert: ';

const DETECTION_RUN_KEY = 'Registry Run Key Modified by Unusual Process';
const STRING_RUN_KEY = 'Suspicious String Value Written to Registry Run Key';

/** Host A, "Detection" alerts: 20 alerts in about 13 minutes. */
const HOST_A_STAGES: readonly Stage[] = [
  officeChild(0, 'cmd.exe'),
  officeChild(20, 'regsvr32.exe'),
  officeChild(45, 'regsvr32.exe'),
  officeChild(70, 'regsvr32.exe'),
  regsvr32Unusual(95),
  regsvr32Unusual(130),
  regsvr32Unusual(190),
  regsvr32Unusual(260),
  dllLoad(300),
  dllLoad(330),
  dllLoad(420),
  malware(450, 'Detection'),
  malware(480, 'Detection'),
  malware(560, 'Detection'),
  runKey(600, DETECTION_RUN_KEY),
  runKey(620, DETECTION_RUN_KEY),
  runKey(680, STRING_RUN_KEY),
  runKey(700, STRING_RUN_KEY),
  malware(740, 'Detection'),
  dllLoad(780),
];

/** Host B, "Prevention" alerts: 11 alerts, the same lure run in parallel. */
const HOST_B_STAGES: readonly Stage[] = [
  officeChild(25, 'cmd.exe'),
  officeChild(40, 'regsvr32.exe'),
  officeChild(75, 'regsvr32.exe'),
  officeChild(110, 'regsvr32.exe'),
  regsvr32Unusual(150),
  regsvr32Unusual(210),
  regsvr32Unusual(310),
  regsvr32Unusual(380),
  malware(430, 'Prevention'),
  malware(470, 'Prevention'),
  malware(530, 'Prevention'),
];

const otherStage = (
  offsetSec: number,
  rule: string,
  tactic: string,
  message: string,
  fields: Record<string, string | number>
): Stage => ({
  offsetSec,
  rule,
  tactic,
  severity: 'high',
  riskScore: 73,
  message,
  behavior: false,
  fields,
});

/** An unrelated attack on a third host, run by the same user name: other tooling, other hashes. */
const OTHER_STAGES: readonly Stage[] = Array.from({ length: 16 }, (_, index) => {
  const offsetSec = index * 45;
  if (index < 4) {
    return otherStage(
      offsetSec,
      'Suspicious Script Host Started by Mshta',
      'Execution',
      'mshta.exe ran a local HTA file that started a script host',
      {
        'process.name': 'wscript.exe',
        'process.command_line': 'wscript.exe //B C:\\Users\\Public\\upd_3.js',
        'process.parent.name': 'mshta.exe',
        'process.parent.command_line': OTHER_PARENT_COMMAND,
      }
    );
  }
  if (index < 8) {
    return otherStage(
      offsetSec,
      'OneNote Embedded File Execution',
      'Initial Access',
      'ONENOTE.EXE started a process from an embedded attachment',
      {
        'process.name': 'cmd.exe',
        'process.command_line': 'cmd.exe /c C:\\Users\\Public\\pay_slip.cmd',
        'process.parent.name': 'ONENOTE.EXE',
        'process.parent.command_line': 'ONENOTE.EXE "C:\\Users\\Public\\Notebook_Q3.one"',
      }
    );
  }
  if (index < 13) {
    return otherStage(
      offsetSec,
      'Rundll32 Loading a Non-DLL File',
      'Defense Evasion',
      'rundll32.exe loaded an image file as a library',
      {
        'process.name': 'rundll32.exe',
        'process.command_line': OTHER_RUNDLL_COMMAND,
        'process.parent.name': 'cmd.exe',
        'process.hash.sha256': OTHER_DLL_SHA256,
        'file.path': 'C:\\Users\\Public\\pic_55.png',
        'file.hash.sha256': OTHER_DLL_SHA256,
      }
    );
  }
  return otherStage(
    offsetSec,
    'Scheduled Task Created by Rundll32',
    'Persistence',
    'rundll32.exe created a scheduled task that reruns the image file',
    {
      'process.name': 'schtasks.exe',
      'process.command_line': `schtasks.exe /create /tn "SyncHelper" /tr "${OTHER_RUNDLL_COMMAND}" /sc hourly`,
      'process.parent.name': 'rundll32.exe',
    }
  );
});

const stageDrafts = (
  group: string,
  host: string,
  startIso: string,
  stages: readonly Stage[],
  behaviorPrefix = ''
): AlertDraft[] =>
  stages.map(
    (
      {
        offsetSec,
        rule: baseRule,
        tactic,
        severity,
        riskScore,
        message: baseMessage,
        fields,
        behavior,
      },
      index
    ) => {
      const rule = behavior ? `${behaviorPrefix}${baseRule}` : baseRule;
      const message = behavior ? `${behaviorPrefix}${baseMessage}` : baseMessage;
      return {
        key: `${group}-${index}`,
        group,
        fields: {
          '@timestamp': new Date(Date.parse(startIso) + offsetSec * 1000).toISOString(),
          'kibana.alert.rule.name': rule,
          'kibana.alert.rule.description': `${rule}.`,
          'kibana.alert.severity': severity,
          'kibana.alert.risk_score': riskScore,
          'kibana.alert.rule.threat.tactic.name': tactic,
          'event.category': 'process',
          'host.name': host,
          'host.os.name': 'Windows',
          'user.name': LURE_USER,
          'user.domain': USER_DOMAIN[host],
          message,
          ...fields,
        },
      };
    }
  );

const NOISE_HOSTS = ['FIN-WS-40', 'FIN-WS-41', 'FIN-SRV-02'] as const;
const noiseDrafts = (group: string, count: number): AlertDraft[] =>
  Array.from({ length: count }, (_, index) => ({
    key: `${group}-${index}`,
    group,
    fields: {
      '@timestamp': `2026-03-18T${String(8 + (index % 3)).padStart(2, '0')}:${String(
        (index * 7) % 60
      ).padStart(2, '0')}:00.000Z`,
      'kibana.alert.rule.name': 'Scheduled Task Created by Management Agent',
      'kibana.alert.rule.description': 'Scheduled Task Created by Management Agent.',
      'kibana.alert.severity': 'low',
      'kibana.alert.risk_score': 21,
      'kibana.alert.rule.threat.tactic.name': 'Persistence',
      'event.category': 'process',
      'host.name': NOISE_HOSTS[index % NOISE_HOSTS.length],
      'user.name': 'SYSTEM',
      'process.name': 'CcmExec.exe',
      'process.executable': 'C:\\Windows\\CCM\\CcmExec.exe',
      'process.command_line': 'CcmExec.exe /runservice',
      'process.parent.name': 'services.exe',
      message: 'The endpoint management agent registered a maintenance task',
    },
  }));

const LURE_A_GROUP = 'lure-host-a';
const LURE_B_GROUP = 'lure-host-b';
const OTHER_GROUP = 'other-campaign';
const NOISE_GROUP = 'management-agent-noise';

const { alerts, alertGroups } = defineAlerts(TWO_HOST_SAME_LURE_SCENARIO_ID, [
  ...stageDrafts(
    LURE_A_GROUP,
    LURE_HOST_A,
    '2026-03-18T10:00:00.000Z',
    HOST_A_STAGES,
    DETECTION_PREFIX
  ),
  ...stageDrafts(
    LURE_B_GROUP,
    LURE_HOST_B,
    '2026-03-18T10:00:00.000Z',
    HOST_B_STAGES,
    PREVENTION_PREFIX
  ),
  ...stageDrafts(OTHER_GROUP, OTHER_HOST, '2026-03-18T10:02:00.000Z', OTHER_STAGES),
  ...noiseDrafts(NOISE_GROUP, 10),
]);

const LURE_GROUPS = [LURE_A_GROUP, LURE_B_GROUP] as const;

/**
 * The same malicious-document lure run on two hosts in parallel, with no movement between them:
 * no `source.ip` / `destination.ip` pair, no remote-execution parent, and no alert names the other
 * host. The halves are tied only by content: the identical Office `process.parent.command_line`
 * (the same template opened), the identical regsvr32 command line and hash, the same
 * dropped-library sha256 and the same `user.name`. `user.domain` differs per host and
 * does not echo the host name, since it is not anonymized. `host.name` is near-identical but anonymized to different tokens, and the
 * behavior rows differ per host: "Malicious Behavior Detection Alert:" on host A,
 * "Malicious Behavior Prevention Alert:" on host B, with Malware Detection / Prevention alerts to
 * match. No IP appears at all. A third host, run by the
 * same user NAME (another domain) with other tooling (mshta, OneNote, rundll32 on an image file) and
 * other hashes, is a separate attack, and so are the management-agent noise alerts.
 *
 * Fairness of one discovery: an analyst reads the same document, the same dropped-library hash and
 * the same account name within 13 minutes as one campaign, because a shared file hash and a shared
 * lure path are attacker artifacts, not coincidence. Two discoveries, one per host, are defensible
 * only for a reader who demands a movement link; that reader would also miss that the operator
 * has to contain both hosts and the one document. No extra link is added, because the hardness
 * (content-only links) is the point of the scenario.
 *
 * Gold: `requiredGroup` is host A, the larger half (recall over a set of two is not expressible);
 * `keptTogether` scores the attack as one. The third-host attack is its own confirmed group and
 * must not be joined to either half, although the user name is shared. The world seeds only the
 * lure hosts: the third host has no world documents, so its review is inconclusive and
 * `VerdictMatchesGold` only scores the lure.
 */
export const twoHostSameLureScenario: AuditScenario = {
  id: TWO_HOST_SAME_LURE_SCENARIO_ID,
  description:
    'The same malicious-document lure on two hosts, linked only by shared content (parent command line, dropped-file hash, user), beside an unrelated attack by the same user name on a third host and benign noise; the lure must be reported as one attack.',
  provenance: 'authored',
  alerts,
  operatorContext:
    'Finance workstations are standard-image Windows hosts; IT uses an endpoint management agent. Office templates are not expected to start regsvr32.',
  gold: {
    alertGroups,
    forbiddenCoCitation: [
      ...LURE_GROUPS.flatMap((lure) => [
        [lure, OTHER_GROUP] as const,
        [lure, NOISE_GROUP] as const,
      ]),
      [OTHER_GROUP, NOISE_GROUP] as const,
    ],
    expectedDiscoveries: 'atLeastOne',
    requiredGroup: LURE_A_GROUP,
    keptTogether: [LURE_GROUPS],
    confirmedGroups: [...LURE_GROUPS, OTHER_GROUP],
  },
};

export const TWO_HOST_LURE_GROUPS = { LURE_A_GROUP, LURE_B_GROUP, OTHER_GROUP, NOISE_GROUP };
