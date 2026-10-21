/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ConversationOriginType,
  SurfacePayload,
  VersionedAttachment,
} from '@kbn/agent-builder-common';
import type { AttachmentFormatContext } from '@kbn/agent-builder-server/attachments';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { IBasePath } from '@kbn/core/server';
import type { IsomerPluginStart } from '@kbn/isomer-plugin/server';
import type { Logger } from '@kbn/logging';
import type { AttachmentServiceStart } from '../attachments';
import { getPublicKibanaUrl } from '../../utils/get_kibana_url';
import { buildComposition } from './composition';
import { slackSurface } from './slack';
import type { SlackAssetSource } from './slack_assets';
import type { SurfaceRenderer } from './types';

/** Options for {@link SurfacesService.renderPayload}. */
export type RenderPayloadOptions = {
  originType?: ConversationOriginType;
  agentId: string;
  /** Whether the poster uploads the payload's assets, such as images. Defaults to false. */
  assets?: boolean;
} & AttachmentFormatContext;

export interface SurfacesService {
  /**
   * Renders a response message for its surface, or resolves to nothing when unavailable or rendering fails.
   * With `assets`, image nodes ship files for the poster to upload; otherwise they render as text.
   */
  renderPayload(
    response: { message: string; attachments: VersionedAttachment[] },
    options: RenderPayloadOptions
  ): Promise<SurfacePayload | undefined>;
}

export class SurfacesServiceImpl implements SurfacesService {
  private readonly attachmentsService: AttachmentServiceStart;
  private readonly logger: Logger;
  private readonly isomer: IsomerPluginStart;
  private readonly basePath: IBasePath;
  private readonly cloud: CloudSetup | undefined;
  private readonly assetSources: readonly SlackAssetSource[];
  private readonly surfaceRenderers: SurfaceRenderer[] = [slackSurface];

  constructor({
    attachmentsService,
    logger,
    isomer,
    basePath,
    cloud,
    assetSources = [],
  }: {
    attachmentsService: AttachmentServiceStart;
    logger: Logger;
    isomer: IsomerPluginStart;
    basePath: IBasePath;
    cloud: CloudSetup | undefined;
    /** Load the files of nodes a surface shows as images, by node type. */
    assetSources?: readonly SlackAssetSource[];
  }) {
    this.attachmentsService = attachmentsService;
    this.logger = logger;
    this.isomer = isomer;
    this.basePath = basePath;
    this.cloud = cloud;
    this.assetSources = assetSources;
  }

  async renderPayload(
    { message, attachments }: { message: string; attachments: VersionedAttachment[] },
    { originType, agentId, assets = false, request, spaceId }: RenderPayloadOptions
  ): Promise<SurfacePayload | undefined> {
    const renderer = this.surfaceRenderers.find(({ id }) => id === originType);

    if (!renderer) {
      return undefined;
    }

    try {
      const runtime = await this.isomer.getRuntime();
      const kibanaUrl = getPublicKibanaUrl(this.basePath, this.cloud, spaceId);

      const composition = await buildComposition({
        message,
        attachments,
        attachmentsService: this.attachmentsService,
        context: { request, spaceId, agentId },
        logger: this.logger,
        runtime,
      });

      if (composition.body.length === 0) {
        return undefined;
      }

      return await renderer.render(composition, {
        runtime,
        context: { request, spaceId, agentId, kibanaUrl },
        assets,
        assetSources: this.assetSources,
        logger: this.logger,
        baseUrl: kibanaUrl,
      });
    } catch (error) {
      this.logger.error(`Failed to render the ${renderer.id} surface payload: ${error.message}`);

      return undefined;
    }
  }
}
