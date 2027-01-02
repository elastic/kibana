/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Path from 'path';

/** The logs of the stack on the start version and of the stack after the upgrade live in separate folders. */
export type UpgradeLogStage = 'old_version' | 'new_version';

export const getUpgradeLogsDir = (runDir: string, stage: UpgradeLogStage): string =>
  Path.join(runDir, 'logs', stage);

export type UpgradeLogFindingKind = 'fatal' | 'migration error' | 'elasticsearch error';

export interface UpgradeLogFinding {
  kind: UpgradeLogFindingKind;
  file: string;
  line: number;
  text: string;
}

const MAX_FINDING_LENGTH = 500;
// The level is the second field of a log line: [date][LEVEL][logger]. The same text inside a message is not a level.
const FATAL_LEVEL = /^\[[^\]]*\]\[FATAL\s*\]/;
const ERROR_LEVEL = /^\[[^\]]*\]\[ERROR\s*\]/;
const MIGRATION = /\[savedobjects-service\]|migrat/i;

const isLogFile = (fileName: string): boolean => fileName.endsWith('.log');
// Scout names the Elasticsearch log 'es-cluster-<name>.log'. Every other log in the folder is from Kibana.
const isElasticsearchLog = (fileName: string): boolean => fileName.startsWith('es-');

const listLogFiles = (logsDir: string): string[] =>
  Fs.existsSync(logsDir) ? Fs.readdirSync(logsDir).filter(isLogFile).sort() : [];

/** Returns what a log line means for the upgrade, or nothing for an ordinary line. */
export const classifyUpgradeLogLine = (
  fileName: string,
  text: string
): UpgradeLogFindingKind | undefined => {
  if (isElasticsearchLog(fileName)) {
    return ERROR_LEVEL.test(text) || FATAL_LEVEL.test(text) ? 'elasticsearch error' : undefined;
  }
  // Kibana logs at the fatal level only right before it exits.
  if (FATAL_LEVEL.test(text)) {
    return 'fatal';
  }
  return ERROR_LEVEL.test(text) && MIGRATION.test(text) ? 'migration error' : undefined;
};

const findErrorLines = (logsDir: string): UpgradeLogFinding[] =>
  listLogFiles(logsDir).flatMap((file) => {
    const findings: UpgradeLogFinding[] = [];
    const lines = Fs.readFileSync(Path.join(logsDir, file), 'utf8').split('\n');
    for (const [index, text] of lines.entries()) {
      const kind = classifyUpgradeLogLine(file, text);
      if (kind) {
        findings.push({ kind, file, line: index + 1, text: text.trim() });
      }
      // Kibana exits after a fatal line. What it logs on the way down is not about the upgrade.
      if (kind === 'fatal') {
        break;
      }
    }
    return findings;
  });

// The same error at another time is the same error, so the leading timestamp is left out.
const withoutTimestamp = (text: string): string => text.replace(/^\[[^\]]*\]/, '');

export interface ScanUpgradeLogsOptions {
  /** Logs of the stack before the upgrade. An error it logged too was not caused by the upgrade. */
  oldVersionLogsDir?: string;
}

/**
 * Reads every log in the folder and returns the lines that point at a failed upgrade. A fatal line
 * is always returned.
 */
export const scanUpgradeLogs = (
  logsDir: string,
  { oldVersionLogsDir }: ScanUpgradeLogsOptions = {}
): UpgradeLogFinding[] => {
  const loggedBeforeUpgrade = new Set(
    oldVersionLogsDir
      ? findErrorLines(oldVersionLogsDir).map(({ text }) => withoutTimestamp(text))
      : []
  );

  return findErrorLines(logsDir)
    .filter(
      ({ kind, text }) => kind === 'fatal' || !loggedBeforeUpgrade.has(withoutTimestamp(text))
    )
    .map((finding) => ({ ...finding, text: finding.text.slice(0, MAX_FINDING_LENGTH) }));
};

export const formatUpgradeLogFinding = ({ kind, file, line, text }: UpgradeLogFinding): string =>
  `${kind} | ${file}:${line} | ${text}`;

export interface KibanaFatalWatch {
  /** Resolves with the first fatal line of a Kibana log in the folder. Stays pending when there is none. */
  fatalLine: Promise<string>;
  stop: () => void;
}

/**
 * Watches the Kibana logs of a folder while Kibana starts. Kibana from source keeps its dev process
 * running after the server crashed, so without this a failed start is only noticed at the start timeout.
 */
export const watchForKibanaFatal = (
  logsDir: string,
  intervalMs: number = 1000
): KibanaFatalWatch => {
  const readPositions = new Map<string, number>();
  const unfinishedLines = new Map<string, string>();
  let timer: NodeJS.Timeout | undefined;

  const readNewLines = (file: string): string[] => {
    const filePath = Path.join(logsDir, file);
    const position = readPositions.get(file) ?? 0;
    const { size } = Fs.statSync(filePath);
    if (size <= position) {
      return [];
    }
    const buffer = Buffer.alloc(size - position);
    const fd = Fs.openSync(filePath, 'r');
    try {
      Fs.readSync(fd, buffer, 0, buffer.length, position);
    } finally {
      Fs.closeSync(fd);
    }
    readPositions.set(file, size);

    const lines = ((unfinishedLines.get(file) ?? '') + buffer.toString('utf8')).split('\n');
    unfinishedLines.set(file, lines.pop() ?? '');
    return lines;
  };

  const stop = (): void => {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  const fatalLine = new Promise<string>((resolve) => {
    timer = setInterval(() => {
      for (const file of listLogFiles(logsDir).filter((name) => !isElasticsearchLog(name))) {
        const line = readNewLines(file).find((text) => FATAL_LEVEL.test(text));
        if (line !== undefined) {
          stop();
          resolve(line.trim().slice(0, MAX_FINDING_LENGTH));
          return;
        }
      }
    }, intervalMs);
  });

  return { fatalLine, stop };
};
