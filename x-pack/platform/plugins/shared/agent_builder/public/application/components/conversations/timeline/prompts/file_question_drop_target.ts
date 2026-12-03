/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type FileQuestionDropHandler = (file: File) => void;

let currentHandler: FileQuestionDropHandler | undefined;

/**
 * Registers the pending `file` question's picker as the composer drop target; returns an
 * unregister function. Module-level because the chat page renders a single composer and at
 * most one pending file question, and their closest shared ancestor owns neither.
 */
export const registerFileQuestionDropTarget = (handler: FileQuestionDropHandler): (() => void) => {
  currentHandler = handler;
  return () => {
    if (currentHandler === handler) {
      currentHandler = undefined;
    }
  };
};

/** The pending `file` question's drop handler, when one is on screen. */
export const getFileQuestionDropTarget = (): FileQuestionDropHandler | undefined => currentHandler;
