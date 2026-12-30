/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * A conversation starter: a card on the new conversation empty state that fills the input with its
 * prompt, or its label when it has none, when clicked. The user can edit the text and sends it.
 */
export interface ConversationStarter {
  /**
   * Short text shown on the card. It also fills the input when the starter has no prompt.
   */
  label: string;
  /**
   * Optional longer text that fills the input instead of the label when the card is clicked. It is
   * not shown on the card, so it should say what the label says.
   */
  prompt?: string;
}

/** The most conversation starters shown at once. */
export const MAX_CONVERSATION_STARTERS = 3;

/** The most characters a label of a conversation starter should have. */
export const CONVERSATION_STARTER_LABEL_MAX_LENGTH = 30;
