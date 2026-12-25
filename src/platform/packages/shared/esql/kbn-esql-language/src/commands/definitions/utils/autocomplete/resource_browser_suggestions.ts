/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createIndicesBrowserSuggestion } from '../../../registry/complete_items';
import type { ICommandCallbacks, ICommandContext, ISuggestionItem } from '../../../registry/types';
import { isRestartingExpression } from '../query_text';

export async function getIndicesBrowserSuggestion({
  callbacks,
  context,
}: {
  callbacks?: ICommandCallbacks;
  context?: ICommandContext;
}): Promise<ISuggestionItem | undefined> {
  const canSuggestResourceBrowser = (await callbacks?.canSuggestResourceBrowser?.()) ?? false;
  if (!canSuggestResourceBrowser || context?.isCursorInSubquery) {
    return undefined;
  }

  return createIndicesBrowserSuggestion();
}

export function shouldSuggestIndicesBrowserAfterComma(commandText: string): boolean {
  const normalizedCommandText = commandText.trimEnd();
  return Boolean(isRestartingExpression(commandText)) && /,\s*\/?$/i.test(normalizedCommandText);
}
