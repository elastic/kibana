/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-oblt';

/** Drives the attachment card that an Agent Builder conversation renders inline. */
export class AgentChat {
  public readonly attachmentCard: Locator;
  public readonly primaryAction: Locator;
  public readonly moreActions: Locator;

  constructor(private readonly page: ScoutPage) {
    this.attachmentCard = this.page.testSubj.locator('agentBuilderTimelineAttachmentEvent');
    this.primaryAction = this.attachmentCard.getByTestId('agentBuilderAttachmentPrimaryAction');
    this.moreActions = this.attachmentCard.getByTestId('agentBuilderAttachmentMoreActions');
  }

  async gotoConversation(conversationId: string) {
    await this.page.gotoApp(`agent_builder/conversations/${conversationId}`, {
      readyWhen: this.attachmentCard,
    });
  }

  cardSection(testSubj: string): Locator {
    return this.attachmentCard.getByTestId(testSubj);
  }

  /** An action kept behind the card's "More actions" menu, which renders in a portal. */
  async openMoreAction(label: string): Promise<Locator> {
    await this.moreActions.click();
    const action = this.page.getByRole('menuitem', { name: label });
    await action.waitFor({ state: 'visible' });
    return action;
  }
}
