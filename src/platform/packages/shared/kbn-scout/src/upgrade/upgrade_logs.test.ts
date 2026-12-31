/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import {
  classifyUpgradeLogLine,
  formatUpgradeLogFinding,
  getUpgradeLogsDir,
  scanUpgradeLogs,
  watchForKibanaFatal,
} from './upgrade_logs';

const KIBANA_INFO =
  '[2026-12-30T10:00:00.000+02:00][INFO ][savedobjects-service] [.kibana] Migration completed after 1210ms';
const KIBANA_MIGRATION_ERROR =
  "[2026-12-30T10:00:01.000+02:00][ERROR][savedobjects-service] [.kibana] Action failed with 'Unknown types'";
const KIBANA_OTHER_ERROR =
  '[2026-12-30T10:00:02.000+02:00][ERROR][plugins.fleet] Fleet setup failed';
const KIBANA_FATAL =
  '[2026-12-30T10:00:03.000+02:00][FATAL][root] Error: Unable to complete saved object migrations for the [.kibana] index';
// A message can contain the text of a level. Only the level field of the line counts.
const KIBANA_INFO_WITH_FATAL_TEXT =
  '[2026-12-31T12:23:34.534+00:00][INFO ][plugins.example] Received text containing [FATAL] marker';
const KIBANA_INFO_WITH_ERROR_TEXT =
  '[2026-12-31T12:23:35.000+00:00][INFO ][savedobjects-service] The migration logged [ERROR] once';
const ES_INFO = '[2026-12-30T10:00:00,000][INFO ][o.e.n.Node               ] [scout] started';
const ES_INFO_WITH_ERROR_TEXT =
  '[2026-12-30T10:00:00,250][INFO ][o.e.c.m.MetadataService  ] [scout] created index [ERROR]';
const ES_ERROR =
  '[2026-12-30T10:00:00,500][ERROR][o.e.b.Elasticsearch      ] [scout] fatal exception while booting Elasticsearch';

describe('upgrade logs', () => {
  let logsDir: string;

  beforeEach(() => {
    logsDir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'scout-upgrade-logs-'));
  });

  afterEach(() => {
    Fs.rmSync(logsDir, { recursive: true, force: true });
  });

  it('keeps the logs of the old and the new version in separate folders of the run', () => {
    expect(getUpgradeLogsDir('/run', 'old_version')).toBe(Path.join('/run', 'logs', 'old_version'));
    expect(getUpgradeLogsDir('/run', 'new_version')).toBe(Path.join('/run', 'logs', 'new_version'));
  });

  describe('classifyUpgradeLogLine', () => {
    it.each([
      ['kibana.log', KIBANA_INFO, undefined],
      ['kibana.log', KIBANA_MIGRATION_ERROR, 'migration error'],
      ['kibana.log', KIBANA_OTHER_ERROR, undefined],
      ['kibana.log', KIBANA_FATAL, 'fatal'],
      ['kibana.log', KIBANA_INFO_WITH_FATAL_TEXT, undefined],
      ['kibana.log', KIBANA_INFO_WITH_ERROR_TEXT, undefined],
      ['es-cluster-scout.log', ES_INFO, undefined],
      ['es-cluster-scout.log', ES_INFO_WITH_ERROR_TEXT, undefined],
      ['es-cluster-scout.log', ES_ERROR, 'elasticsearch error'],
    ])('reads a line of %s as expected', (fileName, text, expected) => {
      expect(classifyUpgradeLogLine(fileName, text)).toBe(expected);
    });
  });

  describe('scanUpgradeLogs', () => {
    it('returns nothing for a folder that does not exist or has clean logs', () => {
      expect(scanUpgradeLogs(Path.join(logsDir, 'missing'))).toEqual([]);

      Fs.writeFileSync(
        Path.join(logsDir, 'kibana.log'),
        [KIBANA_INFO, KIBANA_OTHER_ERROR].join('\n')
      );
      expect(scanUpgradeLogs(logsDir)).toEqual([]);
    });

    it('finds the error lines of every log with their file and line', () => {
      Fs.writeFileSync(
        Path.join(logsDir, 'kibana.log'),
        [KIBANA_INFO, KIBANA_MIGRATION_ERROR, KIBANA_FATAL].join('\n')
      );
      Fs.writeFileSync(Path.join(logsDir, 'es-cluster-scout.log'), [ES_INFO, ES_ERROR].join('\n'));
      Fs.writeFileSync(Path.join(logsDir, 'notes.txt'), KIBANA_FATAL);

      const findings = scanUpgradeLogs(logsDir);

      expect(findings.map(({ kind, file, line }) => [kind, file, line])).toEqual([
        ['elasticsearch error', 'es-cluster-scout.log', 2],
        ['migration error', 'kibana.log', 2],
        ['fatal', 'kibana.log', 3],
      ]);
      expect(formatUpgradeLogFinding(findings[2])).toBe(`fatal | kibana.log:3 | ${KIBANA_FATAL}`);
    });

    it('stops at the fatal line of a Kibana log, because the rest is Kibana shutting down', () => {
      Fs.writeFileSync(
        Path.join(logsDir, 'kibana.log'),
        [KIBANA_MIGRATION_ERROR, KIBANA_FATAL, KIBANA_MIGRATION_ERROR].join('\n')
      );

      expect(scanUpgradeLogs(logsDir).map(({ kind, line }) => [kind, line])).toEqual([
        ['migration error', 1],
        ['fatal', 2],
      ]);
    });

    it('leaves out an error that the old version logged too, but never a fatal line', () => {
      const oldVersionLogsDir = Path.join(logsDir, 'old_version');
      const newVersionLogsDir = Path.join(logsDir, 'new_version');
      Fs.mkdirSync(oldVersionLogsDir);
      Fs.mkdirSync(newVersionLogsDir);
      const laterEsError = ES_ERROR.replace('10:00:00,500', '10:05:00,123');
      const newEsError = laterEsError.replace('fatal exception', 'failed to upgrade an index');
      Fs.writeFileSync(Path.join(oldVersionLogsDir, 'es-cluster-scout.log'), ES_ERROR);
      Fs.writeFileSync(Path.join(oldVersionLogsDir, 'kibana.log'), KIBANA_FATAL);
      Fs.writeFileSync(
        Path.join(newVersionLogsDir, 'es-cluster-scout.log'),
        [laterEsError, newEsError].join('\n')
      );
      Fs.writeFileSync(Path.join(newVersionLogsDir, 'kibana.log'), KIBANA_FATAL);

      const findings = scanUpgradeLogs(newVersionLogsDir, { oldVersionLogsDir });

      expect(findings.map(({ kind, file, line }) => [kind, file, line])).toEqual([
        ['elasticsearch error', 'es-cluster-scout.log', 2],
        ['fatal', 'kibana.log', 1],
      ]);
    });
  });

  describe('watchForKibanaFatal', () => {
    it('resolves with the fatal line once Kibana writes it', async () => {
      const logFile = Path.join(logsDir, 'kibana.log');
      Fs.writeFileSync(logFile, `${KIBANA_INFO}\n`);
      const watch = watchForKibanaFatal(logsDir, 5);

      // The line arrives in two writes, as it can when the log is read while Kibana writes it.
      setTimeout(() => Fs.appendFileSync(logFile, KIBANA_FATAL.slice(0, 40)), 20);
      setTimeout(() => Fs.appendFileSync(logFile, `${KIBANA_FATAL.slice(40)}\n`), 40);

      await expect(watch.fatalLine).resolves.toBe(KIBANA_FATAL);
    });

    it('ignores the Elasticsearch log and a message that only contains the text [FATAL]', async () => {
      Fs.writeFileSync(Path.join(logsDir, 'es-cluster-scout.log'), `${ES_ERROR}\n`);
      Fs.writeFileSync(
        Path.join(logsDir, 'kibana.log'),
        `${KIBANA_MIGRATION_ERROR}\n${KIBANA_INFO_WITH_FATAL_TEXT}\n`
      );
      const watch = watchForKibanaFatal(logsDir, 5);
      let fatalLine: string | undefined;
      void watch.fatalLine.then((line) => {
        fatalLine = line;
      });

      await new Promise((resolve) => setTimeout(resolve, 60));
      watch.stop();

      expect(fatalLine).toBeUndefined();
    });
  });
});
