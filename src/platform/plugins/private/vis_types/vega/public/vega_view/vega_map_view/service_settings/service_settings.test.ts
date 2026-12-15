/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  DEFAULT_EMS_DARKMAP_ID,
  DEFAULT_EMS_ROADMAP_DESATURATED_ID,
  DEFAULT_EMS_ROADMAP_ID,
} from '@kbn/maps-ems-plugin/common';
import type { EMSClient, FileLayer, TMSService } from '@elastic/ems-client';
import type { MapConfig, TileMapConfig } from '@kbn/maps-ems-plugin/public';
import { ServiceSettings } from './service_settings';
import type { FileLayer as ServiceFileLayer, TmsLayer } from './service_settings_types';

type MockTMSService = Pick<
  TMSService,
  'getId' | 'getMinZoom' | 'getMaxZoom' | 'getAttributions' | 'getUrlTemplate'
>;

type MockFileLayer = Pick<
  FileLayer,
  | 'getDefaultFormatType'
  | 'getDefaultFormatMeta'
  | 'getDisplayName'
  | 'getId'
  | 'getCreatedAt'
  | 'getFieldsInLanguage'
  | 'getAttributions'
>;

interface MockEMSClient {
  addQueryParams: EMSClient['addQueryParams'];
  getFileLayers(): Promise<MockFileLayer[]>;
  getTMSServices(): Promise<MockTMSService[]>;
}

interface MockLayerOptions {
  id: string;
  min: number;
  max: number;
  attributions: ReturnType<TMSService['getAttributions']>;
  url: string;
}

function makeMockLayer({ id, min, max, attributions, url }: MockLayerOptions): MockTMSService {
  return {
    getId() {
      return id;
    },
    async getMinZoom() {
      return min;
    },
    async getMaxZoom() {
      return max;
    },
    getAttributions() {
      return attributions;
    },
    async getUrlTemplate() {
      return url;
    },
  };
}

function createMockEMSClient(): MockEMSClient {
  return {
    addQueryParams() {},
    async getFileLayers() {
      return [
        {
          getDefaultFormatType() {
            return 'geojson';
          },
          getDefaultFormatMeta() {
            return {};
          },
          getDisplayName() {
            return 'Foobar Countries';
          },
          getId() {
            return 'foobar_countries';
          },
          getCreatedAt() {
            return '';
          },
          getFieldsInLanguage() {
            return [];
          },
          getAttributions() {
            return [{ url: 'http://foobar/com', label: 'foobar' }];
          },
        },
      ];
    },
    async getTMSServices() {
      return [
        makeMockLayer({
          id: DEFAULT_EMS_ROADMAP_ID,
          min: 0,
          max: 10,
          attributions: [{ url: 'https://foobar.com', label: 'foobar' }],
          url: 'https://tiles.foobar/raster/styles/osm-bright/{z}/{x}/{y}.png?elastic_tile_service_tos=agree&my_app_name=kibana&my_app_version=1.2.3&license=sspl',
        }),
        makeMockLayer({
          id: DEFAULT_EMS_ROADMAP_DESATURATED_ID,
          min: 0,
          max: 18,
          attributions: [{ url: 'https://foobar.com', label: 'foobar' }],
          url: 'https://tiles.foobar/raster/styles/osm-bright-desaturated/{z}/{x}/{y}.png?elastic_tile_service_tos=agree&my_app_name=kibana&my_app_version=1.2.3&license=sspl',
        }),
        makeMockLayer({
          id: DEFAULT_EMS_DARKMAP_ID,
          min: 0,
          max: 22,
          attributions: [{ url: 'https://foobar.com', label: 'foobar' }],
          url: 'https://tiles.foobar/raster/styles/dark-matter/{z}/{x}/{y}.png?elastic_tile_service_tos=agree&my_app_name=kibana&my_app_version=1.2.3&license=sspl',
        }),
      ];
    },
  };
}

describe('service_settings (FKA tile_map test)', function () {
  const emsFileApiUrl = 'https://files.foobar';
  const emsTileApiUrl = 'https://tiles.foobar';

  const defaultTilemapConfig: TileMapConfig = {
    options: { attribution: '', minZoom: 0, maxZoom: 10 },
  };

  const defaultMapConfig: MapConfig = {
    emsFileApiUrl,
    emsTileApiUrl,
    emsUrl: '',
    emsLandingPageUrl: '',
    emsFontLibraryUrl: '',
    tilemap: defaultTilemapConfig,
    includeElasticMapsService: true,
    emsTileLayerId: {
      bright: DEFAULT_EMS_ROADMAP_ID,
      desaturated: DEFAULT_EMS_ROADMAP_DESATURATED_ID,
      dark: DEFAULT_EMS_DARKMAP_ID,
    },
  };

  function makeServiceSettings(
    mapConfigOptions: Partial<MapConfig> = {},
    tilemapOptions: Partial<Omit<TileMapConfig, 'options'>> & {
      options?: Partial<TileMapConfig['options']>;
    } = {}
  ) {
    return new ServiceSettings(
      { ...defaultMapConfig, ...mapConfigOptions },
      {
        ...defaultTilemapConfig,
        ...tilemapOptions,
        options: { ...defaultTilemapConfig.options, ...tilemapOptions.options },
      },
      // The mock implements only the EMSClient methods ServiceSettings calls in these tests.
      createMockEMSClient() as EMSClient
    );
  }

  describe('tms mods', function () {
    let serviceSettings: ServiceSettings;

    it('should merge in tilemap url', async () => {
      serviceSettings = makeServiceSettings(
        {},
        {
          url: 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
          options: { minZoom: 0, maxZoom: 20 },
        }
      );

      const tilemapServices = await serviceSettings.getTMSServices();
      const expectedSelection: Array<
        Partial<TmsLayer> & { url: string; name?: string; subdomains?: string[] }
      > = [
        {
          attribution: '',
          url: 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
          id: 'TMS in config/kibana.yml',
        },
        {
          id: DEFAULT_EMS_ROADMAP_ID,
          name: 'Road Map - Bright',
          url: 'https://tiles.foobar/raster/styles/osm-bright/{z}/{x}/{y}.png?elastic_tile_service_tos=agree&my_app_name=kibana&my_app_version=1.2.3&license=sspl',
          minZoom: 0,
          maxZoom: 10,
          attribution: `<a rel=\"noreferrer noopener\" href=\"https://foobar.com\">foobar</a>`,
          subdomains: [],
        },
      ];

      expect(tilemapServices.length).toEqual(2); // needs to only include 1 base-map iso 3

      const assertions = tilemapServices.map(async (actualService, index) => {
        const expectedService = expectedSelection[index];
        expect(actualService.id).toEqual(expectedService.id);
        expect(actualService.attribution).toEqual(expectedService.attribution);
        const attrs = await serviceSettings.getAttributesForTMSLayer(actualService, false, false);
        expect(attrs.url).toEqual(expectedService.url);
      });

      return Promise.all(assertions);
    });

    it('should load appropriate EMS attributes for desaturated and dark theme', async () => {
      serviceSettings = makeServiceSettings();
      const tilemapServices = await serviceSettings.getTMSServices();
      const roadMapService = tilemapServices.find(
        (service) => service.id === DEFAULT_EMS_ROADMAP_ID
      );
      if (!roadMapService) {
        throw new Error(`${DEFAULT_EMS_ROADMAP_ID} service not found`);
      }

      const desaturationFalse = await serviceSettings.getAttributesForTMSLayer(
        roadMapService,
        false,
        false
      );
      expect(desaturationFalse.url).toEqual(
        'https://tiles.foobar/raster/styles/osm-bright/{z}/{x}/{y}.png?elastic_tile_service_tos=agree&my_app_name=kibana&my_app_version=1.2.3&license=sspl'
      );
      expect(desaturationFalse).toHaveProperty('maxZoom', 10);

      const desaturationTrue = await serviceSettings.getAttributesForTMSLayer(
        roadMapService,
        true,
        false
      );
      expect(desaturationTrue.url).toEqual(
        'https://tiles.foobar/raster/styles/osm-bright-desaturated/{z}/{x}/{y}.png?elastic_tile_service_tos=agree&my_app_name=kibana&my_app_version=1.2.3&license=sspl'
      );
      expect(desaturationTrue).toHaveProperty('maxZoom', 18);

      const darkThemeDesaturationFalse = await serviceSettings.getAttributesForTMSLayer(
        roadMapService,
        false,
        true
      );
      expect(darkThemeDesaturationFalse.url).toEqual(
        'https://tiles.foobar/raster/styles/dark-matter/{z}/{x}/{y}.png?elastic_tile_service_tos=agree&my_app_name=kibana&my_app_version=1.2.3&license=sspl'
      );
      expect(darkThemeDesaturationFalse).toHaveProperty('maxZoom', 22);

      const darkThemeDesaturationTrue = await serviceSettings.getAttributesForTMSLayer(
        roadMapService,
        true,
        true
      );

      expect(darkThemeDesaturationTrue.url).toEqual(
        'https://tiles.foobar/raster/styles/dark-matter/{z}/{x}/{y}.png?elastic_tile_service_tos=agree&my_app_name=kibana&my_app_version=1.2.3&license=sspl'
      );
      expect(darkThemeDesaturationTrue).toHaveProperty('maxZoom', 22);
    });

    it('should exclude EMS', async () => {
      serviceSettings = makeServiceSettings(
        {
          includeElasticMapsService: false,
        },
        {
          url: 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
          options: { minZoom: 0, maxZoom: 20 },
        }
      );
      const tilemapServices = await serviceSettings.getTMSServices();
      const expected = [
        {
          attribution: '',
          url: 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
          id: 'TMS in config/kibana.yml',
        },
      ];
      expect(tilemapServices.length).toEqual(1);
      expect(tilemapServices[0].attribution).toEqual(expected[0].attribution);
      expect(tilemapServices[0].id).toEqual(expected[0].id);
      const attrs = await serviceSettings.getAttributesForTMSLayer(
        tilemapServices[0],
        false,
        false
      );
      expect(attrs.url).toEqual(expected[0].url);
    });

    it('should exclude all when no tilemap configured in the yml', async () => {
      serviceSettings = makeServiceSettings({
        includeElasticMapsService: false,
      });
      const tilemapServices = await serviceSettings.getTMSServices();
      expect(tilemapServices).toEqual([]);
    });
  });

  describe('File layers', function () {
    it('should exclude all when not configured', async () => {
      const serviceSettings = makeServiceSettings({
        includeElasticMapsService: false,
      });
      const fileLayers = await serviceSettings.getFileLayers();
      const expected: ServiceFileLayer[] = [];
      expect(fileLayers).toEqual(expected);
    });

    it('should sanitize EMS attribution', async () => {
      const serviceSettings = makeServiceSettings();
      const fileLayers = await serviceSettings.getFileLayers();
      const fileLayer = fileLayers.find((layer) => {
        return layer.id === 'foobar_countries';
      });
      expect(fileLayer?.attribution).toEqual(
        `<a rel=\"noreferrer noopener\" href=\"http://foobar/com\">foobar</a>`
      );
    });
  });
});
