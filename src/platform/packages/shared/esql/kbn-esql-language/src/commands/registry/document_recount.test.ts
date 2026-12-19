/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { esqlCommandRegistry } from '.';

it('opts only reviewed commands into document recounts', () => {
  const commands = esqlCommandRegistry
    .getAllCommandNames()
    .filter((name) => esqlCommandRegistry.getCommandByName(name)?.metadata.supportsDocumentRecount);

  expect(commands.sort()).toEqual([
    'dissect',
    'drop',
    'enrich',
    'eval',
    'fillnull',
    'grok',
    'highlight',
    'inline stats',
    'ip_location',
    'keep',
    'registered_domain',
    'rename',
    'sort',
    'uri_parts',
    'user_agent',
    'where',
  ]);
});
