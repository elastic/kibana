/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Sandbox Alerts: alerts raised inside the isolated sandbox while a file was detonated. They are
 * not real alerts (they are never written to the alerts index), and the UI always says so.
 * Fake data for the prototype.
 */

export type SandboxSeverity = 'High' | 'Medium' | 'Low';

export interface SandboxAlert {
  id: string;
  rule: string;
  severity: SandboxSeverity;
  status: string;
  /** What the sandbox detection engine observed. */
  description: string;
  /** Process that triggered the detection inside the sandbox. */
  process: string;
  technique: string;
  detectedAt: string;
}

export const SEVERITY_ORDER: SandboxSeverity[] = ['High', 'Medium', 'Low'];

export const SEVERITY_COLOR: Record<SandboxSeverity, string> = {
  High: '#da8b45',
  Medium: '#d1c066',
  Low: '#6db19a',
};

export const SANDBOX_ALERTS: SandboxAlert[] = [
  {
    id: 'sa1',
    rule: 'Process Injection via CreateRemoteThread',
    severity: 'High',
    status: 'Detected',
    description:
      'The sample wrote code into the memory of another running process and started a remote thread in it, a common way to hide malware inside a trusted process.',
    process: 'invoice_Q3_final.exe (pid 4120)',
    technique: 'Process Injection · T1055',
    detectedAt: '2026-11-11T09:42:10.000Z',
  },
  {
    id: 'sa2',
    rule: 'Outbound Connection to Known C2 Infrastructure',
    severity: 'High',
    status: 'Detected',
    description:
      'The sample connected to 185.220.101.47, an address that matches a Suricata ET MALWARE rule for NukeBot command and control traffic.',
    process: 'svchost32.exe (pid 4120)',
    technique: 'Command and Control · T1071',
    detectedAt: '2026-11-11T09:42:31.000Z',
  },
  {
    id: 'sa3',
    rule: 'YARA Match: Win32_NukeBot',
    severity: 'High',
    status: 'Detected',
    description:
      'Unpacked memory of the sample matched the Win32_NukeBot YARA rule for the NukeBot malware family.',
    process: 'invoice_Q3_final.exe (pid 3988)',
    technique: 'Execution · T1204',
    detectedAt: '2026-11-11T09:42:44.000Z',
  },
  {
    id: 'sa4',
    rule: 'Registry Run Key Persistence',
    severity: 'Medium',
    status: 'Detected',
    description:
      'The sample added itself to the Run registry key so that it starts again every time the user signs in.',
    process: 'svchost32.exe (pid 4120)',
    technique: 'Persistence · T1547',
    detectedAt: '2026-11-11T09:43:02.000Z',
  },
  {
    id: 'sa5',
    rule: 'Scheduled Task Created by Unsigned Binary',
    severity: 'Medium',
    status: 'Detected',
    description:
      'An unsigned binary created a scheduled task that runs a file from the AppData folder.',
    process: 'svchost32.exe (pid 4120)',
    technique: 'Persistence · T1053',
    detectedAt: '2026-11-11T09:43:15.000Z',
  },
  {
    id: 'sa6',
    rule: 'Executable Dropped in AppData',
    severity: 'Low',
    status: 'Detected',
    description: 'The sample wrote a new executable file into the AppData\\Roaming folder.',
    process: 'invoice_Q3_final.exe (pid 3988)',
    technique: 'Defense Evasion · T1036',
    detectedAt: '2026-11-11T09:41:58.000Z',
  },
];

export const countBySeverity = (alerts: SandboxAlert[]): Record<SandboxSeverity, number> => ({
  High: alerts.filter((a) => a.severity === 'High').length,
  Medium: alerts.filter((a) => a.severity === 'Medium').length,
  Low: alerts.filter((a) => a.severity === 'Low').length,
});
