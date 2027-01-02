/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile, writeFile } from 'fs/promises';
import { resolve } from 'path';
import { run } from '@kbn/dev-cli-runner';
import { createFailError } from '@kbn/dev-cli-errors';
import { EMOJI_DATA_COMMIT, EMOJI_DATA_VERSION } from '../src/emoji_data_version';

const TABLE_PATH = resolve(__dirname, '../src/slack_emoji.json');

interface EmojiDataEntry {
  unified: string;
  short_names: string[];
}

const isEmojiDataEntry = (value: unknown): value is EmojiDataEntry =>
  typeof value === 'object' &&
  value !== null &&
  'unified' in value &&
  typeof value.unified === 'string' &&
  'short_names' in value &&
  Array.isArray(value.short_names) &&
  value.short_names.every((name: unknown) => typeof name === 'string');

/** The commit the committed table was generated from, if it can be read. */
const readTableCommit = async (): Promise<string | undefined> => {
  try {
    const table: unknown = JSON.parse(await readFile(TABLE_PATH, 'utf8'));
    return typeof table === 'object' && table !== null && 'commit' in table
      ? String(table.commit)
      : undefined;
  } catch {
    return undefined;
  }
};

/** `1F7E0` or `1F44D-1F3FB` as the characters it names. */
const toEmoji = (unified: string): string =>
  String.fromCodePoint(...unified.split('-').map((codePoint) => parseInt(codePoint, 16)));

run(
  async ({ log, flags }) => {
    if (flags['if-outdated'] && (await readTableCommit()) === EMOJI_DATA_COMMIT) {
      log.info(`The Slack emoji table is already generated from ${EMOJI_DATA_VERSION}`);
      return;
    }
    const url = `https://raw.githubusercontent.com/iamcal/emoji-data/${EMOJI_DATA_COMMIT}/emoji.json`;
    log.info(`Downloading ${url}`);
    const response = await fetch(url);
    if (!response.ok) {
      throw createFailError(`Could not download ${url}: ${response.status} ${response.statusText}`);
    }
    const entries: unknown = await response.json();
    if (!Array.isArray(entries) || !entries.every(isEmojiDataEntry)) {
      throw createFailError(`${url} is not a list of emoji with unified and short_names`);
    }

    const emoji = Object.fromEntries(
      entries
        .flatMap(({ unified, short_names: names }) =>
          names.map((name): [string, string] => [name, toEmoji(unified)])
        )
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    );
    await writeFile(
      TABLE_PATH,
      `${JSON.stringify(
        { version: EMOJI_DATA_VERSION, commit: EMOJI_DATA_COMMIT, emoji },
        null,
        2
      )}\n`
    );
    log.success(`Wrote ${Object.keys(emoji).length} shortcodes to ${TABLE_PATH}`);
  },
  {
    description: `Generates the Slack emoji shortcode table from iamcal/emoji-data ${EMOJI_DATA_VERSION}.`,
    flags: {
      boolean: ['if-outdated'],
      help: `
        --if-outdated  Only download and write the table when it was generated from another commit
      `,
    },
  }
);
