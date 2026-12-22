/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { uniqBy } from 'lodash';
import type { ISuggestionItem } from '../../../registry/types';

/**
 * Given a suggestion item, decorates it with editor.action.triggerSuggest
 * that triggers the autocomplete dialog again after accepting the suggestion.
 *
 * If the suggestion item already has a custom command, it will preserve it, by attaching
 * the triggerSuggest command as part of a multiCommands execution.
 */
export function withAutoSuggest(suggestionItem: ISuggestionItem): ISuggestionItem {
  const triggerAutoSuggestCommand = {
    title: 'Trigger Suggestion Dialog',
    id: 'editor.action.triggerSuggest',
  };

  return appendCommandToSuggestionItem(suggestionItem, triggerAutoSuggestCommand);
}

/**
 * Appends a command to a suggestion item, preserving existing commands by using multiCommands if necessary.
 * @param suggestionItem
 * @param commandToAppend
 * @returns
 */
export function appendCommandToSuggestionItem(
  suggestionItem: ISuggestionItem,
  commandToAppend: ISuggestionItem['command']
): ISuggestionItem {
  if (!commandToAppend) {
    return suggestionItem;
  }

  // If the suggestion has multiCommands, append the new command
  if (suggestionItem.command?.id === 'esql.multiCommands') {
    const existingCommands: ISuggestionItem['command'][] = suggestionItem.command.arguments
      ? JSON.parse(suggestionItem.command.arguments[0].commands)
      : [];

    return {
      ...suggestionItem,
      command: createMultiCommand([...existingCommands, commandToAppend]),
    };
  }

  // If the suggestion already has a command, use multiCommands to execute the existing one
  // and then the new command
  const command =
    suggestionItem.command && suggestionItem.command.id !== commandToAppend.id
      ? createMultiCommand([suggestionItem.command, commandToAppend])
      : commandToAppend;

  return {
    ...suggestionItem,
    command,
  };
}

function createMultiCommand(
  commands: Array<ISuggestionItem['command']>
): ISuggestionItem['command'] {
  return {
    id: 'esql.multiCommands',
    title: 'Execute multiple commands',
    arguments: [
      {
        commands: JSON.stringify(uniqBy(commands, 'id')),
      },
    ],
  };
}
