/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Plugin } from '@kbn/core/server';
import { z } from '@kbn/zod';
import { LAYER_TYPE } from '@kbn/maps-plugin/common';
import type { MapsServerSetup } from '@kbn/maps-plugin/server';
import { CUSTOM_RASTER_SOURCE_TYPE } from '../common';

const customRasterSourceSchema = z
  .object({
    type: z.literal(CUSTOM_RASTER_SOURCE_TYPE),
  })
  .strict();

type CustomRasterSourceDescriptor = z.infer<typeof customRasterSourceSchema>;

interface SetupDeps {
  maps: MapsServerSetup;
}

export class MapsCustomRasterSourcePlugin implements Plugin<void, void, SetupDeps> {
  public setup(core: CoreSetup, { maps }: SetupDeps) {
    // Register the custom raster source with the Maps server.
    // The same source type is registered with the Maps public plugin, see public/plugin.ts.
    maps.registerSource<CustomRasterSourceDescriptor>({
      type: CUSTOM_RASTER_SOURCE_TYPE,
      layerTypes: [LAYER_TYPE.RASTER_TILE],
      schema: customRasterSourceSchema,
      // The source has no keys other than type so the stored descriptor is the same as the API descriptor.
      transformOut: () => ({ type: CUSTOM_RASTER_SOURCE_TYPE }),
    });
  }

  public start() {}

  public stop() {}
}
