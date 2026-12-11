/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout-security';

/**
 * Runs `copy` (a click on a copy button) and returns the text it copied. EUI copies by selecting
 * a hidden node and running `document.execCommand('copy')`, so this records the selection at that
 * moment instead of reading the system clipboard, which a headless browser may not expose.
 */
export const captureCopiedText = async (
  page: ScoutPage,
  copy: () => Promise<void>
): Promise<string> => {
  await page.evaluate(() => {
    const execCommand = document.execCommand.bind(document);
    document.execCommand = (commandId: string, showUI?: boolean, value?: string) => {
      document.body.dataset.scoutCopied = String(window.getSelection());
      return execCommand(commandId, showUI, value);
    };
  });
  await copy();
  return page.evaluate(() => document.body.dataset.scoutCopied ?? '');
};
