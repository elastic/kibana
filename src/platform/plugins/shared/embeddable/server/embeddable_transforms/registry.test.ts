/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getDrilldownRegistry } from '../drilldowns/registry';
import { getEmbeddableServerRegistry } from './registry';

describe('embeddable server registry', () => {
  test('returns the getReplacementPanel of the registered definition with its transforms', () => {
    const registry = getEmbeddableServerRegistry(getDrilldownRegistry());
    const getReplacementPanel = jest.fn();
    registry.registerEmbeddableServerDefinition('source', { title: 'Source', getReplacementPanel });

    expect(registry.getEmbeddableTransforms('source').getReplacementPanel).toBe(
      getReplacementPanel
    );
    expect(registry.getEmbeddableTransforms('unknown').getReplacementPanel).toBeUndefined();
  });

  test('returns the getPanelToStore of the registered definition with its transforms', () => {
    const registry = getEmbeddableServerRegistry(getDrilldownRegistry());
    const getPanelToStore = jest.fn();
    registry.registerEmbeddableServerDefinition('source', { title: 'Source', getPanelToStore });

    expect(registry.getEmbeddableTransforms('source').getPanelToStore).toBe(getPanelToStore);
    expect(registry.getEmbeddableTransforms('unknown').getPanelToStore).toBeUndefined();
  });
});
