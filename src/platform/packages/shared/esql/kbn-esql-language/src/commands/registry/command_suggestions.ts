/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { type ISuggestionItem, SuggestionCategory } from './types';
import { esqlCommandRegistry } from '.';
import { buildDocumentation } from '../definitions/utils/documentation';
import { withAutoSuggest } from '../definitions/utils/autocomplete/suggestion_commands';
import { techPreviewLabel } from '../definitions/constants';

/** Builds one suggestion per visible command (and per command type, such as `LOOKUP JOIN`). */
export const getCommandAutocompleteDefinitions = (commands: string[]): ISuggestionItem[] => {
  const suggestions: ISuggestionItem[] = [];

  for (const command of commands) {
    const commandDefinition = esqlCommandRegistry.getCommandByName(command);
    if (commandDefinition?.metadata?.hidden || !commandDefinition) {
      continue;
    }

    const label = commandDefinition.name.toUpperCase();
    const text = `${commandDefinition.name.toUpperCase()} `;
    const types = commandDefinition.metadata?.types ?? [
      {
        name: '',
        description: '',
      },
    ];

    for (const type of types) {
      let detail = type.description || commandDefinition.metadata.description;
      if (commandDefinition.metadata.preview) {
        detail = `**[${techPreviewLabel}]** ${detail}`;
      }
      const suggestion: ISuggestionItem = withAutoSuggest({
        label: type.name ? `${type.name.toLocaleUpperCase()} ${label}` : label,
        text: type.name ? `${type.name.toLocaleUpperCase()} ${text}` : text,
        kind: 'Method',
        documentation: {
          value: buildDocumentation(
            detail,
            commandDefinition.metadata.declaration,
            commandDefinition.metadata.examples
          ),
        },
        category: SuggestionCategory.COMMAND,
      });

      suggestions.push(suggestion);
    }
  }

  return suggestions;
};
