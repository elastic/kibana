/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';
import type { Unit } from '../public/services/unit_repository';

const EMPTY_UNIT: Unit = {
  unit: { sources: [], destinations: [], pipelines: [] },
  ui_metadata: {},
};

/** The unit a story's node reads, as both the saved unit and the staged one. */
export const StoryUnitContext = createContext<Unit>(EMPTY_UNIT);

/**
 * Stands in for the canvas state in stories, which have no canvas machine. It has only what the
 * nodes in the stories read.
 */
export const useCanvasPersistedUnit = (): Unit => useContext(StoryUnitContext);

export const useCanvasUnitDefinition = (): Unit => useContext(StoryUnitContext);
