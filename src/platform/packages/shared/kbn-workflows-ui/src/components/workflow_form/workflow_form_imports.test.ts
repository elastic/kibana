/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// RJSF is large: every surface must draw forms through the lazy `WorkflowForm`, so the renderer
// loads on demand. A static import of the renderer anywhere in the entry would load it with the
// page, and the optimizer would then promote RJSF into the chunk every Kibana page preloads.
const mockLoaded: string[] = [];

jest.mock('@kbn/workflows-form-renderer', () => {
  mockLoaded.push('@kbn/workflows-form-renderer');
  return { WorkflowFormContent: () => null };
});

describe('workflow form imports', () => {
  it('does not load the renderer until a form is drawn', async () => {
    await import('.');
    expect(mockLoaded).toEqual([]);
  });
});
