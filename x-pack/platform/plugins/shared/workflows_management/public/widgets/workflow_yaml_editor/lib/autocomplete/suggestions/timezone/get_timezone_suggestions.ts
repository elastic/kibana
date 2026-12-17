/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { monaco } from '@kbn/monaco';
import { timezoneNames } from '@kbn/workflows';

/** Suggest time zones supported by both trigger quotas and schedules. */
export function getTimezoneSuggestions(
  range: monaco.IRange,
  prefix: string = ''
): monaco.languages.CompletionItem[] {
  const suggestions: monaco.languages.CompletionItem[] = [];

  const filteredTimezones = prefix
    ? timezoneNames.filter((tz) => tz.toLowerCase().includes(prefix.toLowerCase()))
    : timezoneNames;

  // Limit to 25 suggestions for performance
  const limitedTimezones = filteredTimezones.slice(0, 25);

  limitedTimezones.forEach((timezone) => {
    const offset = moment.tz(timezone).format('Z');
    const offsetText = moment.tz(timezone).format('z');

    suggestions.push({
      label: timezone,
      kind: monaco.languages.CompletionItemKind.EnumMember,
      insertText: timezone,
      range,
      documentation: {
        value: `**${timezone}**\n\nOffset: ${offset} (${offsetText})\n\nUse \`settings.timezone\` for quota resets and \`rrule.tzid\` for schedules.`,
      },
      filterText: timezone,
      sortText: timezone.startsWith('UTC') ? `!${timezone}` : timezone, // Prioritize UTC timezones
      detail: `Timezone: ${offset}`,
      preselect: timezone === 'UTC',
      insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, // Ensure full replacement
    });
  });

  return suggestions;
}
