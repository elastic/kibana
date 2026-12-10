/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ApplicationStart } from '@kbn/core/public';
import { apiPublishesDiscoverParams } from '@kbn/discover-utils';
import { i18n } from '@kbn/i18n';
import {
  apiPublishesTitle,
  getTitle,
  type EmbeddableApiContext,
} from '@kbn/presentation-publishing';
import type { Action } from '@kbn/ui-actions-plugin/public';
import { map } from 'rxjs';
import type { DiscoverAppLocator, DiscoverAppLocatorParams } from '../../../common';
import { NEW_TAB_ID } from '../../../common/constants';
import { ACTION_OPEN_IN_DISCOVER } from '../constants';

/** "Explore in Discover" for any panel that publishes the params to open Discover with. */
export class OpenInDiscoverAction implements Action<EmbeddableApiContext> {
  public readonly id = ACTION_OPEN_IN_DISCOVER;
  public readonly type = ACTION_OPEN_IN_DISCOVER;
  public readonly order = 20;

  constructor(
    private readonly application: ApplicationStart,
    private readonly locator: DiscoverAppLocator
  ) {}

  getDisplayName(): string {
    return i18n.translate('discover.embeddable.action.openInDiscover.displayName', {
      defaultMessage: 'Explore in Discover',
    });
  }

  getIconType(): string {
    return 'productDiscover';
  }

  private hasDiscoverAccess(): boolean {
    return Boolean(this.application.capabilities.discover_v2?.show);
  }

  // An arrow property, because ActionInternal copies this method without binding it.
  public readonly couldBecomeCompatible = ({ embeddable }: EmbeddableApiContext): boolean =>
    this.hasDiscoverAccess() && apiPublishesDiscoverParams(embeddable);

  getCompatibilityChangesSubject({ embeddable }: EmbeddableApiContext) {
    return apiPublishesDiscoverParams(embeddable)
      ? embeddable.canOpenInDiscover$.pipe(map(() => undefined))
      : undefined;
  }

  async isCompatible({ embeddable }: EmbeddableApiContext): Promise<boolean> {
    return (
      this.hasDiscoverAccess() &&
      apiPublishesDiscoverParams(embeddable) &&
      embeddable.canOpenInDiscover$.getValue()
    );
  }

  async getHref({ embeddable }: EmbeddableApiContext): Promise<string | undefined> {
    if (!apiPublishesDiscoverParams(embeddable)) return;
    const params = await embeddable.getDiscoverParams();
    if (!params) return;
    const title = apiPublishesTitle(embeddable) ? getTitle(embeddable) : undefined;
    return this.locator.getRedirectUrl({
      ...params,
      // Panels build `esqlControls` with getEsqlControls, which leaves out the controls' layout
      // (width, grow). Discover does not read it.
      esqlControls: params.esqlControls as DiscoverAppLocatorParams['esqlControls'],
      // A new tab, so the user's open Discover tabs are kept.
      tab: { id: NEW_TAB_ID, ...(title ? { label: title } : {}) },
    });
  }

  async execute(context: EmbeddableApiContext): Promise<void> {
    const href = await this.getHref(context);
    if (href) window.open(href, '_blank');
  }
}
