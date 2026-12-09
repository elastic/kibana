/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';
import { getFieldValue } from '@kbn/discover-utils';

/** What the sandbox found for a file that was already detonated. */
export interface AlertFileDetonation {
  verdict: 'Malicious' | 'Suspicious' | 'Benign';
  score: number;
  /** The single most important finding of the report. */
  keyFinding: string;
}

/** A file that is part of an alert, with its detonation result when it has one. Fake data. */
export interface AlertFile {
  id: string;
  fileName: string;
  sha256: string;
  hostName: string;
  /** Short description of how the file relates to the alert. */
  description: string;
  detonation?: AlertFileDetonation;
}

/** Files of an alert: the one that triggered it and the ones it dropped or downloaded. */
export const getAlertFiles = (hit: DataTableRecord): AlertFile[] => {
  const hostName = (getFieldValue(hit, 'host.name') as string | undefined) ?? '-';
  return [
    {
      id: 'alert-file',
      fileName:
        (getFieldValue(hit, 'file.name') as string | undefined) ??
        (getFieldValue(hit, 'process.name') as string | undefined) ??
        'invoice_Q3_final.exe',
      sha256:
        (getFieldValue(hit, 'file.hash.sha256') as string | undefined) ??
        '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f',
      hostName,
      description: 'File on the host that triggered this alert',
      detonation: {
        verdict: 'Malicious',
        score: 92,
        keyFinding: 'Contacts C2 server 185.220.101.47',
      },
    },
    {
      id: 'dropped-file',
      fileName: 'svchost32.exe',
      sha256: 'a41f09c2d7e83b6f1c5a9d04e7b2c8f13a6d5e90b4c7f2a1d8e6b3095c4a77c2',
      hostName,
      description: 'Dropped by the process in %APPDATA%\\Roaming',
    },
    {
      id: 'downloaded-file',
      fileName: 'update_helper.dll',
      sha256: 'e0c7bb53a19d4f8e62b07c3d5a1f9e84d6b2c70a3f5e19d8c4b6a2071e3f1d90',
      hostName,
      description: 'Downloaded from 185.220.101.47 over HTTPS',
    },
  ];
};
