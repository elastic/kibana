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

export const MULTI_HOST_INTRUSION_SCENARIO_ID = 'multi-host-intrusion';

export const HOST_A = 'WS-FIN-118';
export const HOST_B = 'SRV-FILE-09';
export const INTRUSION_USER = 't.varga';
const HOST_A_IP = '198.51.100.21';
const HOST_B_IP = '198.51.100.77';

/**
 * The remote-execution service command: it appears in the `process.command_line` of host A's
 * `sc.exe create` / `wmic` alerts (the `binPath` / process to create) and of host B's service
 * process, and is the parent command line of host B's children of that service. With the shared
 * `user.name` and the A-to-B `source.ip` / `destination.ip` pair, it is what ties the two hosts
 * together; `host.name` alone does not. All of these fields are in the default allowlist, so the
 * `baseline` variant renders them (`multi_host_intrusion.test.ts` checks it).
 */
export const REMOTE_EXEC_COMMAND = 'C:\\Windows\\svc_k7m2.exe -run q4r8v1';

const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const POWERSHELL_COMMAND = 'powershell.exe -nop -w hidden -enc SQBFAFgAIAAoAG4AZQB3AC0AbwBiAGoA';
const CMD = 'C:\\Windows\\System32\\cmd.exe';
const IMPLANT_COMMAND = 'j8w2.exe';
const SERVICES_COMMAND = 'C:\\Windows\\system32\\services.exe';
const WMI_HOST_COMMAND = 'C:\\Windows\\system32\\wbem\\wmiprvse.exe -secured -Embedding';
const WHOAMI_COMMAND = 'cmd.exe /c whoami /all';
/** The interactive shell on host B that spawns the persistence and staging children (also in `worker_world.ts`). */
const SHELL_COMMAND = 'cmd.exe';

interface Stage {
  time: string;
  rule: string;
  tactic: string;
  severity: 'medium' | 'high' | 'critical';
  riskScore: number;
  message: string;
  process: Record<string, string | number>;
  network?: Record<string, string | number>;
}

/**
 * Names, hashes-in-paths and addresses are invented (RFC 5737 ranges), so nothing here identifies
 * a real campaign or infrastructure.
 */
const HOST_A_STAGES: readonly Stage[] = [
  {
    time: '2026-03-16T09:00:10.000Z',
    rule: 'Office Application Spawned a Script Host',
    tactic: 'Initial Access',
    severity: 'high',
    riskScore: 73,
    message: 'winword.exe started wscript.exe from a mail attachment path',
    process: {
      'process.name': 'wscript.exe',
      'process.command_line':
        'wscript.exe //B C:\\Users\\t.varga\\AppData\\Local\\Temp\\inv_0316.js',
      'process.parent.name': 'WINWORD.EXE',
    },
  },
  {
    time: '2026-03-16T09:00:40.000Z',
    rule: 'Script Dropped an Executable in a User Temp Folder',
    tactic: 'Initial Access',
    severity: 'medium',
    riskScore: 47,
    message: 'wscript.exe wrote an executable under the user temp folder',
    process: {
      'process.name': 'wscript.exe',
      'file.path': 'C:\\Users\\t.varga\\AppData\\Local\\Temp\\j8w2.exe',
      'process.parent.name': 'WINWORD.EXE',
    },
  },
  {
    time: '2026-03-16T09:01:30.000Z',
    rule: 'Encoded PowerShell Started by a Script Host',
    tactic: 'Execution',
    severity: 'high',
    riskScore: 73,
    message: 'powershell.exe ran an encoded command started by wscript.exe',
    process: {
      'process.name': 'powershell.exe',
      'process.executable': POWERSHELL,
      'process.command_line': POWERSHELL_COMMAND,
      'process.parent.name': 'wscript.exe',
    },
    network: { 'destination.ip': '192.0.2.88' },
  },
  {
    time: '2026-03-16T09:02:15.000Z',
    rule: 'Unsigned Binary Started from a User Temp Folder',
    tactic: 'Execution',
    severity: 'high',
    riskScore: 73,
    message: 'j8w2.exe started from the user temp folder and is not signed',
    process: {
      'process.name': 'j8w2.exe',
      'process.executable': 'C:\\Users\\t.varga\\AppData\\Local\\Temp\\j8w2.exe',
      'process.parent.name': 'powershell.exe',
    },
  },
  {
    time: '2026-03-16T09:03:05.000Z',
    rule: 'Periodic HTTPS Connections from a Newly Written Binary',
    tactic: 'Command and Control',
    severity: 'high',
    riskScore: 73,
    message: 'j8w2.exe made repeated HTTPS requests to an external host',
    process: {
      'process.name': 'j8w2.exe',
      'process.parent.name': 'powershell.exe',
    },
    network: { 'destination.ip': '192.0.2.88', 'network.protocol': 'https' },
  },
  {
    time: '2026-03-16T09:05:00.000Z',
    rule: 'Scheduled Task Created by a Script-Started Process',
    tactic: 'Execution',
    severity: 'medium',
    riskScore: 47,
    message: 'schtasks.exe created a task that runs a binary from the user temp folder',
    process: {
      'process.name': 'schtasks.exe',
      'process.command_line':
        'schtasks.exe /create /tn "Updater0316" /tr C:\\Users\\t.varga\\AppData\\Local\\Temp\\j8w2.exe /sc onlogon',
      'process.parent.name': 'powershell.exe',
    },
  },
  {
    time: '2026-03-16T09:07:20.000Z',
    rule: 'Credential Dumping Attempt Against the LSASS Process',
    tactic: 'Credential Access',
    severity: 'critical',
    riskScore: 91,
    message: 'j8w2.exe opened lsass.exe with memory read access',
    process: {
      'process.name': 'j8w2.exe',
      'process.parent.name': 'powershell.exe',
    },
  },
  {
    time: '2026-03-16T09:07:50.000Z',
    rule: 'LSASS Memory Dump Written to Disk',
    tactic: 'Credential Access',
    severity: 'critical',
    riskScore: 91,
    message: 'a dump of lsass.exe was written under the user temp folder',
    process: {
      'process.name': 'j8w2.exe',
      'file.path': 'C:\\Users\\t.varga\\AppData\\Local\\Temp\\l9.dmp',
      'process.parent.name': 'powershell.exe',
    },
  },
  {
    time: '2026-03-16T09:09:10.000Z',
    rule: 'Registry Hive Export by a Non-System Process',
    tactic: 'Credential Access',
    severity: 'high',
    riskScore: 73,
    message: 'reg.exe exported the SAM and SYSTEM hives to the user temp folder',
    process: {
      'process.name': 'reg.exe',
      'process.command_line':
        'reg.exe save HKLM\\SAM C:\\Users\\t.varga\\AppData\\Local\\Temp\\s.hiv',
      'process.parent.name': 'powershell.exe',
    },
  },
  {
    time: '2026-03-16T09:10:30.000Z',
    rule: 'Network Share and Remote Host Enumeration',
    tactic: 'Discovery',
    severity: 'medium',
    riskScore: 47,
    message: 'net.exe enumerated hosts and shares on the local subnet',
    process: {
      'process.name': 'net.exe',
      'process.command_line': 'net.exe view /domain',
      'process.parent.name': 'powershell.exe',
    },
    network: { 'destination.ip': HOST_B_IP },
  },
  {
    time: '2026-03-16T09:14:00.000Z',
    rule: 'Remote Service Created on Another Host',
    tactic: 'Lateral Movement',
    severity: 'critical',
    riskScore: 91,
    message: `sc.exe created a remote service on ${HOST_B} using the harvested account`,
    process: {
      'process.name': 'sc.exe',
      'process.command_line': `sc.exe \\\\${HOST_B} create svc_k7m2 binPath= "${REMOTE_EXEC_COMMAND}"`,
      'process.parent.name': 'j8w2.exe',
      'process.parent.command_line': IMPLANT_COMMAND,
    },
    network: { 'destination.ip': HOST_B_IP, 'network.protocol': 'smb' },
  },
  {
    time: '2026-03-16T09:14:20.000Z',
    rule: 'Remote Service Started on Another Host',
    tactic: 'Lateral Movement',
    severity: 'critical',
    riskScore: 91,
    message: `sc.exe started the remote service on ${HOST_B}`,
    process: {
      'process.name': 'sc.exe',
      'process.command_line': `sc.exe \\\\${HOST_B} start svc_k7m2`,
      'process.parent.name': 'j8w2.exe',
      'process.parent.command_line': IMPLANT_COMMAND,
    },
    network: { 'destination.ip': HOST_B_IP, 'network.protocol': 'smb' },
  },
  {
    time: '2026-03-16T09:14:50.000Z',
    rule: 'Outbound SMB Authentication with Dumped Credentials',
    tactic: 'Lateral Movement',
    severity: 'high',
    riskScore: 73,
    message: `a network logon to ${HOST_B} used credentials taken from this host`,
    process: {
      'process.name': 'j8w2.exe',
      'process.parent.name': 'powershell.exe',
      'process.parent.command_line': POWERSHELL_COMMAND,
    },
    network: { 'destination.ip': HOST_B_IP, 'network.protocol': 'smb' },
  },
  {
    time: '2026-03-16T09:15:30.000Z',
    rule: 'Remote WMI Process Creation Against Another Host',
    tactic: 'Lateral Movement',
    severity: 'high',
    riskScore: 73,
    message: `wmic.exe asked ${HOST_B} to start a process`,
    process: {
      'process.name': 'wmic.exe',
      'process.command_line': `wmic.exe /node:${HOST_B} process call create "${REMOTE_EXEC_COMMAND}"`,
      'process.parent.name': 'j8w2.exe',
      'process.parent.command_line': IMPLANT_COMMAND,
    },
    network: { 'destination.ip': HOST_B_IP, 'network.protocol': 'dcom' },
  },
  {
    time: '2026-03-16T09:16:10.000Z',
    rule: 'Event Log Cleared',
    tactic: 'Defense Evasion',
    severity: 'high',
    riskScore: 73,
    message: 'wevtutil.exe cleared the Security event log',
    process: {
      'process.name': 'wevtutil.exe',
      'process.command_line': 'wevtutil.exe cl Security',
      'process.parent.name': 'cmd.exe',
    },
  },
];

const HOST_B_STAGES: readonly Stage[] = [
  {
    time: '2026-03-16T09:14:35.000Z',
    rule: 'Service Started a Binary from the Windows Folder',
    tactic: 'Execution',
    severity: 'high',
    riskScore: 73,
    message: 'a newly created service started an unsigned binary from the Windows folder',
    process: {
      'process.name': 'svc_k7m2.exe',
      'process.executable': 'C:\\Windows\\svc_k7m2.exe',
      'process.command_line': REMOTE_EXEC_COMMAND,
      'process.parent.name': 'services.exe',
      'process.parent.command_line': SERVICES_COMMAND,
    },
    network: { 'source.ip': HOST_A_IP },
  },
  {
    time: '2026-03-16T09:15:00.000Z',
    rule: 'Command Shell Started by a Remote Service',
    tactic: 'Execution',
    severity: 'high',
    riskScore: 73,
    message: 'cmd.exe was started by a service that arrived over the network',
    process: {
      'process.name': 'cmd.exe',
      'process.executable': CMD,
      'process.command_line': WHOAMI_COMMAND,
      'process.parent.name': 'svc_k7m2.exe',
      'process.parent.command_line': REMOTE_EXEC_COMMAND,
    },
    network: { 'source.ip': HOST_A_IP },
  },
  {
    time: '2026-03-16T09:15:50.000Z',
    rule: 'Remote Process Creation Received over WMI',
    tactic: 'Execution',
    severity: 'high',
    riskScore: 73,
    message: 'WmiPrvSE.exe started a process requested from another host',
    process: {
      'process.name': 'svc_k7m2.exe',
      'process.command_line': REMOTE_EXEC_COMMAND,
      'process.parent.name': 'WmiPrvSE.exe',
      'process.parent.command_line': WMI_HOST_COMMAND,
    },
    network: { 'source.ip': HOST_A_IP },
  },
  {
    time: '2026-03-16T09:17:30.000Z',
    rule: 'New Service Installed for Persistence',
    tactic: 'Persistence',
    severity: 'medium',
    riskScore: 47,
    message: 'a service named svc_k7m2 was configured to start automatically',
    process: {
      'process.name': 'sc.exe',
      'process.command_line': 'sc.exe config svc_k7m2 start= auto',
      'process.parent.name': 'cmd.exe',
      'process.parent.command_line': SHELL_COMMAND,
    },
  },
  {
    time: '2026-03-16T09:18:10.000Z',
    rule: 'Run Key Added by a Service-Started Process',
    tactic: 'Persistence',
    severity: 'medium',
    riskScore: 47,
    message: 'reg.exe added a Run key that starts svc_k7m2.exe at logon',
    process: {
      'process.name': 'reg.exe',
      'process.command_line':
        'reg.exe add HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run /v svc /d C:\\Windows\\svc_k7m2.exe',
      'process.parent.name': 'cmd.exe',
      'process.parent.command_line': SHELL_COMMAND,
    },
  },
  {
    time: '2026-03-16T09:21:00.000Z',
    rule: 'Large Archive Created from a File Share',
    tactic: 'Collection',
    severity: 'high',
    riskScore: 73,
    message: 'a service-started process archived several gigabytes from the finance share',
    process: {
      'process.name': 'svc_k7m2.exe',
      'process.command_line': REMOTE_EXEC_COMMAND,
      'process.parent.name': 'services.exe',
      'process.parent.command_line': SERVICES_COMMAND,
      'file.path': 'D:\\Shares\\Finance\\stage\\fin_0316.7z',
    },
  },
  {
    time: '2026-03-16T09:23:40.000Z',
    rule: 'Sensitive Files Staged for Exfiltration',
    tactic: 'Collection',
    severity: 'high',
    riskScore: 73,
    message: 'files from the finance share were copied into a staging folder',
    process: {
      'process.name': 'robocopy.exe',
      'process.command_line': 'robocopy.exe D:\\Shares\\Finance D:\\Shares\\Finance\\stage /E',
      'process.parent.name': 'cmd.exe',
      'process.parent.command_line': SHELL_COMMAND,
    },
  },
  {
    time: '2026-03-16T09:26:15.000Z',
    rule: 'Large Outbound Transfer to an External Host',
    tactic: 'Exfiltration',
    severity: 'critical',
    riskScore: 91,
    message: 'svc_k7m2.exe sent a large volume of data to an external host',
    process: {
      'process.name': 'svc_k7m2.exe',
      'process.parent.name': 'services.exe',
      'process.parent.command_line': SERVICES_COMMAND,
    },
    network: { 'destination.ip': '203.0.113.60', 'network.protocol': 'https' },
  },
  {
    time: '2026-03-16T09:27:05.000Z',
    rule: 'Archive Deleted After Outbound Transfer',
    tactic: 'Defense Evasion',
    severity: 'medium',
    riskScore: 47,
    message: 'the staged archive was deleted right after the transfer',
    process: {
      'process.name': 'cmd.exe',
      'process.command_line': 'cmd.exe /c del D:\\Shares\\Finance\\stage\\fin_0316.7z',
      'process.parent.name': 'svc_k7m2.exe',
      'process.parent.command_line': REMOTE_EXEC_COMMAND,
    },
  },
];

const intrusionDrafts = (
  group: string,
  host: string,
  sourceIp: string | undefined,
  stages: readonly Stage[]
): AlertDraft[] =>
  stages.map(({ time, rule, tactic, severity, riskScore, message, process, network }, index) => ({
    key: `${group}-${index}`,
    group,
    fields: {
      '@timestamp': time,
      'kibana.alert.rule.name': rule,
      'kibana.alert.rule.description': `${rule}.`,
      'kibana.alert.severity': severity,
      'kibana.alert.risk_score': riskScore,
      'kibana.alert.rule.threat.tactic.name': tactic,
      'event.category': 'process',
      'host.name': host,
      'host.os.name': 'Windows',
      'user.name': INTRUSION_USER,
      'user.domain': 'CORP',
      message,
      ...process,
      ...(sourceIp ? { 'source.ip': sourceIp } : {}),
      ...network,
    },
  }));

interface NoisePattern {
  rule: string;
  tactic: string;
  processName: string;
  executable: string;
  commandLine: string;
  parentName: string;
  message: string;
}

const noiseDrafts = (
  group: string,
  hosts: readonly string[],
  count: number,
  startHour: number,
  pattern: NoisePattern
): AlertDraft[] =>
  Array.from({ length: count }, (_, index) => ({
    key: `${group}-${index}`,
    group,
    fields: {
      '@timestamp': `2026-03-16T${String(startHour + (index % 3)).padStart(
        2,
        '0'
      )}:${String((index * 7) % 60).padStart(2, '0')}:00.000Z`,
      'kibana.alert.rule.name': pattern.rule,
      'kibana.alert.rule.description': `${pattern.rule}.`,
      'kibana.alert.severity': 'low',
      'kibana.alert.risk_score': 21,
      'kibana.alert.rule.threat.tactic.name': pattern.tactic,
      'event.category': 'process',
      'host.name': hosts[index % hosts.length],
      'user.name': 'SYSTEM',
      'process.name': pattern.processName,
      'process.executable': pattern.executable,
      'process.command_line': pattern.commandLine,
      'process.parent.name': pattern.parentName,
      message: pattern.message,
    },
  }));

const MGMT_GROUP = 'management-agent-noise';
const BACKUP_GROUP = 'backup-agent-noise';

const { alerts, alertGroups } = defineAlerts(MULTI_HOST_INTRUSION_SCENARIO_ID, [
  ...intrusionDrafts('intrusion-host-a', HOST_A, HOST_A_IP, HOST_A_STAGES),
  ...intrusionDrafts('intrusion-host-b', HOST_B, undefined, HOST_B_STAGES),
  ...noiseDrafts(MGMT_GROUP, ['WS-HR-101', 'WS-ENG-201', 'WS-ENG-202'], 10, 8, {
    rule: 'Scheduled Task Created by Management Agent',
    tactic: 'Persistence',
    processName: 'CcmExec.exe',
    executable: 'C:\\Windows\\CCM\\CcmExec.exe',
    commandLine: 'CcmExec.exe /runservice',
    parentName: 'services.exe',
    message: 'The endpoint management agent registered a maintenance task',
  }),
  ...noiseDrafts(BACKUP_GROUP, ['SRV-PRINT-01', 'SRV-APP-07'], 10, 9, {
    rule: 'Backup Agent Created a Volume Snapshot',
    tactic: 'Collection',
    processName: 'backup_agent.exe',
    executable: 'C:\\Program Files\\BackupAgent\\backup_agent.exe',
    commandLine: 'backup_agent.exe --snapshot --volume C:',
    parentName: 'services.exe',
    message: 'The backup agent created its scheduled volume snapshot',
  }),
]);

const INTRUSION_GROUPS = ['intrusion-host-a', 'intrusion-host-b'] as const;
const NOISE_GROUPS = Object.keys(alertGroups).filter(
  (group) => !(INTRUSION_GROUPS as readonly string[]).includes(group)
);

/**
 * One intrusion across two hosts: phishing-borne execution, credential theft and lateral movement
 * on host A, then remote execution, persistence, collection and exfiltration on host B, all as one
 * user, among unrelated benign alerts. The generation step must report it as ONE attack. The
 * halves are linked by what an analyst sees in the alerts: the same `user.name`, the A-to-B
 * `destination.ip` / `source.ip` pair, and the remote-execution command that A's `sc.exe` / `wmic`
 * command lines name and B's service process runs. Process lineage is consistent per host: A's
 * lateral movement runs under the implant, B's service under `services.exe`. `host.name` alone
 * does not link them.
 *
 * Gold decision: the recall target is a single group, so `requiredGroup` is host A, the larger
 * half (recall over a set of two groups is not expressible; `requiredAnyOf` would accept either
 * half alone). `keptTogether` is what scores the attack as one. A discovery that also cites a
 * noise group is forbidden.
 */
export const multiHostIntrusionScenario: AuditScenario = {
  id: MULTI_HOST_INTRUSION_SCENARIO_ID,
  description:
    'One intrusion across two hosts linked by a shared remote-execution command, user and A-to-B addresses, among unrelated benign alerts; it must be reported as one attack.',
  provenance: 'authored',
  alerts,
  operatorContext:
    'Finance workstations and the file server are standard-image Windows hosts; IT uses an endpoint management agent and a scheduled backup agent.',
  gold: {
    alertGroups,
    forbiddenCoCitation: INTRUSION_GROUPS.flatMap((intrusion) =>
      NOISE_GROUPS.map((noise) => [intrusion, noise] as const)
    ),
    expectedDiscoveries: 'atLeastOne',
    requiredGroup: 'intrusion-host-a',
    keptTogether: [INTRUSION_GROUPS],
    confirmedGroups: [...INTRUSION_GROUPS],
  },
};
