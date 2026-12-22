/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityNodeViewModel } from '../../types';
import { showStackedShape } from '../../utils';

type DisplayedAiSummaryNode = Pick<EntityNodeViewModel, 'interactive' | 'count' | 'documentsData'>;

/**
 * The AI summary an entity card actually renders: only interactive, single (not grouped) nodes
 * show the panel. The card and the layout share this so the reserved height matches the panel.
 */
export const getDisplayedAiSummary = ({
  interactive,
  count,
  documentsData,
}: DisplayedAiSummaryNode) =>
  interactive && !showStackedShape(count) ? documentsData?.[0]?.entity?.aiSummary : undefined;
