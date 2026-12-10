/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEvidenceAsset } from './asset_evidence';

it('places an alert by conversation first, then by the launch in its ancestry', () => {
  const a = { sessionId: 'a', assetKey: 'hosted|agent_builder|sample' };
  const b = { sessionId: 'b', assetKey: 'install|cursor|machine|' };
  const index = { byConversation: new Map([['a', a]]), byProcess: new Map([['parent', b]]) };
  expect(getEvidenceAsset({ sessionId: 'a', ancestry: ['parent'] }, index)).toBe(a);
  expect(getEvidenceAsset({ ancestry: ['parent'] }, index)).toBe(b);
  expect(getEvidenceAsset({ ancestry: [] }, index)).toBeUndefined();
});
