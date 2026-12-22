/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  AvgIndexPatternColumn,
  CountIndexPatternColumn,
  FormulaIndexPatternColumn,
  MathIndexPatternColumn,
  MedianIndexPatternColumn,
  StructuredDatasourceStates,
  TermsIndexPatternColumn,
} from '@kbn/lens-common';
import type { CustomPaletteParams } from '@kbn/coloring';
import type { LensAttributes } from '../../types';
import { LENS_ITEM_LATEST_VERSION } from '@kbn/lens-common/content_management/constants';

/**
 * Metric with breakdown generated from kibana
 */
export const breakdownMetricAttributes: LensAttributes = {
  title: 'Metric - Breakdown',
  description: 'Metric with breakdown',
  visualizationType: 'lnsMetric',
  state: {
    visualization: {
      layerId: '73144967-199a-451f-a407-e5e5e543cb9e',
      layerType: 'data',
      metricAccessor: '594aa5e9-9163-4b22-a19d-89b3546561d9',
      secondaryMetricAccessor: 'c6c134aa-e1eb-4484-a5da-f864b2ed5095',
      maxAccessor: 'f041d9d0-db1d-4648-8320-a58449159841',
      showBar: true,
      breakdownByAccessor: '7c4894f4-af46-409f-b4b1-731966ea1bb7',
      palette: {
        type: 'palette',
        name: 'status',
        params: {
          name: 'status',
          reverse: false,
          rangeType: 'percent',
          rangeMin: 0,
          rangeMax: 100,
          progression: 'fixed',
          stops: [
            {
              color: '#24c292',
              stop: 33.33,
            },
            {
              color: '#fcd883',
              stop: 66.66,
            },
            {
              color: '#f6726a',
              stop: 100,
            },
          ],
          steps: 3,
          colorStops: [],
          continuity: 'all',
          maxSteps: 5,
        },
      },
      secondaryTrend: {
        type: 'none',
      },
      secondaryNameVisibility: 'before',
    },
    query: {
      query: '',
      language: 'kuery',
    },
    filters: [],
    datasourceStates: {
      formBased: {
        layers: {
          '73144967-199a-451f-a407-e5e5e543cb9e': {
            columns: {
              '594aa5e9-9163-4b22-a19d-89b3546561d9': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: {
                  // @ts-expect-error why is this type erroring?
                  emptyAsNull: true,
                },
              },
              'c6c134aa-e1eb-4484-a5da-f864b2ed5095': {
                label: 'Average of bytes',
                dataType: 'number',
                operationType: 'average',
                sourceField: 'bytes',
                isBucketed: false,
                params: {
                  // @ts-expect-error why is this type erroring?
                  emptyAsNull: true,
                },
              },
              'f041d9d0-db1d-4648-8320-a58449159841': {
                label: 'Static value: 400',
                dataType: 'number',
                operationType: 'static_value',
                isBucketed: false,
                params: {
                  // @ts-expect-error why is this type erroring?
                  value: '400',
                  emptyAsNull: true,
                },
                references: [],
              },
              '7c4894f4-af46-409f-b4b1-731966ea1bb7': {
                label: 'Top 5 values of extension.keyword',
                dataType: 'string',
                operationType: 'terms',
                sourceField: 'extension.keyword',
                isBucketed: true,
                params: {
                  // @ts-expect-error why is this type erroring?
                  size: 5,
                  orderBy: {
                    type: 'column',
                    columnId: '594aa5e9-9163-4b22-a19d-89b3546561d9',
                  },
                  orderDirection: 'desc',
                  otherBucket: true,
                  missingBucket: false,
                  parentFormat: {
                    id: 'terms',
                  },
                  include: [],
                  exclude: [],
                  includeIsRegex: false,
                  excludeIsRegex: false,
                },
              },
            },
            columnOrder: [
              '7c4894f4-af46-409f-b4b1-731966ea1bb7',
              '594aa5e9-9163-4b22-a19d-89b3546561d9',
              'c6c134aa-e1eb-4484-a5da-f864b2ed5095',
              'f041d9d0-db1d-4648-8320-a58449159841',
            ],
            incompleteColumns: {},
            sampling: 1,
          },
        },
      },
      // @ts-expect-error - deprecated layer
      indexpattern: {
        layers: {},
      },
      textBased: {
        layers: {},
      },
    },
    internalReferences: [],
    adHocDataViews: {},
  },
  version: LENS_ITEM_LATEST_VERSION,
  references: [
    {
      type: 'index-pattern',
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'indexpattern-datasource-layer-73144967-199a-451f-a407-e5e5e543cb9e',
    },
  ],
} satisfies LensAttributes;

/**
 * Complex metric generated from kibana
 */
export const complexMetricAttributes: LensAttributes = {
  title: 'Metric - Complex',
  description: 'Complex Lens Metric',
  visualizationType: 'lnsMetric',
  state: {
    visualization: {
      layerId: '73144967-199a-451f-a407-e5e5e543cb9e',
      layerType: 'data',
      metricAccessor: '594aa5e9-9163-4b22-a19d-89b3546561d9',
      secondaryMetricAccessor: 'c6c134aa-e1eb-4484-a5da-f864b2ed5095',
      maxAccessor: 'f041d9d0-db1d-4648-8320-a58449159841',
      color: '#FFf',
      showBar: true,
      primaryPosition: 'top',
      secondaryAlign: 'left',
      secondaryTrend: {
        type: 'none',
      },
      secondaryNameVisibility: 'before',
    },
    query: {
      query: '',
      language: 'kuery',
    },
    filters: [],
    datasourceStates: {
      formBased: {
        layers: {
          '73144967-199a-451f-a407-e5e5e543cb9e': {
            columns: {
              '594aa5e9-9163-4b22-a19d-89b3546561d9': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: {
                  // @ts-expect-error why is this type erroring?
                  emptyAsNull: true,
                },
              },
              'c6c134aa-e1eb-4484-a5da-f864b2ed5095': {
                label: 'Average of bytes',
                dataType: 'number',
                operationType: 'average',
                sourceField: 'bytes',
                isBucketed: false,
                params: {
                  // @ts-expect-error why is this type erroring?
                  emptyAsNull: true,
                },
              },
              'f041d9d0-db1d-4648-8320-a58449159841': {
                label: 'Maximum of bytes',
                dataType: 'number',
                operationType: 'max',
                sourceField: 'bytes',
                isBucketed: false,
                params: {
                  // @ts-expect-error why is this type erroring?
                  emptyAsNull: true,
                },
              },
            },
            columnOrder: [
              '594aa5e9-9163-4b22-a19d-89b3546561d9',
              'c6c134aa-e1eb-4484-a5da-f864b2ed5095',
              'f041d9d0-db1d-4648-8320-a58449159841',
            ],
            incompleteColumns: {},
            sampling: 1,
          },
        },
      },
      // @ts-expect-error - deprecated layer
      indexpattern: {
        layers: {},
      },
      textBased: {
        layers: {},
      },
    },
    internalReferences: [],
    adHocDataViews: {},
  },
  version: LENS_ITEM_LATEST_VERSION,
  references: [
    {
      type: 'index-pattern',
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'indexpattern-datasource-layer-73144967-199a-451f-a407-e5e5e543cb9e',
    },
  ],
} satisfies LensAttributes;

/**
 * Simple metric generated from kibana
 */
export const simpleMetricAttributes: LensAttributes = {
  title: 'Lens Metric - By Ref',
  description: '',
  visualizationType: 'lnsMetric',
  state: {
    visualization: {
      layerId: '2821bd27-b805-4dea-a7d4-123c248e63b1',
      layerType: 'data',
      metricAccessor: '812a7944-731e-4967-8b84-1c8bba4ff04b',
      secondaryTrend: {
        type: 'none',
      },
      secondaryNameVisibility: 'before',
    },
    query: {
      query: '',
      language: 'kuery',
    },
    filters: [],
    datasourceStates: {
      formBased: {
        layers: {
          '2821bd27-b805-4dea-a7d4-123c248e63b1': {
            columns: {
              '812a7944-731e-4967-8b84-1c8bba4ff04b': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: {
                  // @ts-expect-error why is this type erroring?
                  emptyAsNull: true,
                },
              },
            },
            columnOrder: ['812a7944-731e-4967-8b84-1c8bba4ff04b'],
            incompleteColumns: {},
            sampling: 1,
          },
        },
      },
      // @ts-expect-error - deprecated layer
      indexpattern: {
        layers: {},
      },
      textBased: {
        layers: {},
      },
    },
    internalReferences: [],
    adHocDataViews: {},
  },
  version: LENS_ITEM_LATEST_VERSION,
  references: [
    {
      type: 'index-pattern',
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'indexpattern-datasource-layer-2821bd27-b805-4dea-a7d4-123c248e63b1',
    },
  ],
} satisfies LensAttributes;

/**
 * Metric with formula reference columns and rank_by in the terms bucket operation
 */
export const breakdownMetricWithFormulaRefColumnsAttributes: LensAttributes = {
  references: [
    {
      type: 'index-pattern',
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'indexpattern-datasource-layer-fe6cb443-ec2b-4f72-ad1e-87f3f84ad30f',
    },
  ],
  title: 'metric formula',
  visualizationType: 'lnsMetric',
  version: LENS_ITEM_LATEST_VERSION,
  state: {
    visualization: {
      layerId: 'fe6cb443-ec2b-4f72-ad1e-87f3f84ad30f',
      layerType: 'data',
      metricAccessor: '0a9cac71-9abb-426a-b779-069aa1c1a2d2',
      breakdownByAccessor: 'a1282bcf-f6ca-4170-b9ff-b547b6e4e728',
      secondaryMetricAccessor: 'ff842a36-152d-45e4-a23d-67cc333829e5',
      secondaryTrend: {
        type: 'none',
      },
      secondaryNameVisibility: 'before',
    },
    query: {
      query: '',
      language: 'kuery',
    },
    filters: [],
    datasourceStates: {
      formBased: {
        layers: {
          'fe6cb443-ec2b-4f72-ad1e-87f3f84ad30f': {
            columns: {
              '0a9cac71-9abb-426a-b779-069aa1c1a2d2X0': {
                label: 'Part of median(bytes)/average(bytes)',
                dataType: 'number',
                operationType: 'median',
                sourceField: 'bytes',
                isBucketed: false,
                params: {
                  emptyAsNull: false,
                },
                customLabel: true,
              } as MedianIndexPatternColumn,
              '0a9cac71-9abb-426a-b779-069aa1c1a2d2X1': {
                label: 'Part of median(bytes)/average(bytes)',
                dataType: 'number',
                operationType: 'average',
                sourceField: 'bytes',
                isBucketed: false,
                params: {
                  emptyAsNull: false,
                },
                customLabel: true,
              } as AvgIndexPatternColumn,
              // @ts-expect-error
              '0a9cac71-9abb-426a-b779-069aa1c1a2d2X2': {
                label: 'Part of median(bytes)/average(bytes)',
                dataType: 'number',
                operationType: 'math',
                isBucketed: false,
                params: {
                  tinymathAst: {
                    type: 'function',
                    name: 'divide',
                    args: [
                      '0a9cac71-9abb-426a-b779-069aa1c1a2d2X0',
                      '0a9cac71-9abb-426a-b779-069aa1c1a2d2X1',
                    ],
                    location: {
                      min: 0,
                      max: 28,
                    },
                    text: 'median(bytes)/average(bytes)',
                  },
                },
                references: [
                  '0a9cac71-9abb-426a-b779-069aa1c1a2d2X0',
                  '0a9cac71-9abb-426a-b779-069aa1c1a2d2X1',
                ],
                customLabel: true,
              } as MathIndexPatternColumn,
              '0a9cac71-9abb-426a-b779-069aa1c1a2d2': {
                label: 'median(bytes)/average(bytes)',
                dataType: 'number',
                operationType: 'formula',
                isBucketed: false,
                params: {
                  formula: 'median(bytes)/average(bytes)',
                  isFormulaBroken: false,
                },
                references: ['0a9cac71-9abb-426a-b779-069aa1c1a2d2X2'],
              } as FormulaIndexPatternColumn,
              'a1282bcf-f6ca-4170-b9ff-b547b6e4e728': {
                label: 'Top 5 values of geo.dest',
                dataType: 'string',
                operationType: 'terms',
                sourceField: 'geo.dest',
                isBucketed: true,
                params: {
                  size: 5,
                  orderBy: {
                    type: 'column',
                    columnId: 'ff842a36-152d-45e4-a23d-67cc333829e5',
                  },
                  orderDirection: 'desc',
                  otherBucket: true,
                  missingBucket: false,
                  parentFormat: {
                    id: 'terms',
                  },
                  include: [],
                  exclude: [],
                  includeIsRegex: false,
                  excludeIsRegex: false,
                },
              } as TermsIndexPatternColumn,
              'ff842a36-152d-45e4-a23d-67cc333829e5': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: {
                  emptyAsNull: true,
                },
              } as CountIndexPatternColumn,
            },
            columnOrder: [
              'a1282bcf-f6ca-4170-b9ff-b547b6e4e728',
              '0a9cac71-9abb-426a-b779-069aa1c1a2d2',
              '0a9cac71-9abb-426a-b779-069aa1c1a2d2X0',
              '0a9cac71-9abb-426a-b779-069aa1c1a2d2X1',
              '0a9cac71-9abb-426a-b779-069aa1c1a2d2X2',
              'ff842a36-152d-45e4-a23d-67cc333829e5',
            ],
            incompleteColumns: {},
          },
        },
      },
      // @ts-expect-error - deprecated layer
      indexpattern: {
        layers: {},
      },
      textBased: {
        layers: {},
      },
    },
    internalReferences: [],
    adHocDataViews: {},
  },
};

export const defaultColorByValueAttributes: LensAttributes = {
  description: '',
  state: {
    visualization: {
      layerId: '4153c826-5f82-4fb5-942b-5947250e8b58',
      layerType: 'data',
      metricAccessor: '6ffc4622-070d-45ac-ba12-5089f2992217',
      secondaryTrend: {
        type: 'none',
      },
      secondaryNameVisibility: 'before',
      palette: {
        type: 'palette',
        name: 'status',
        params: {
          name: 'status',
          reverse: false,
          rangeType: 'number',
          rangeMin: null,
          rangeMax: null,
          progression: 'fixed',
          // correct stops
          stops: [
            {
              color: '#24c292',
              stop: 1548.66,
            },
            {
              color: '#fcd883',
              stop: 3097.33,
            },
            {
              color: '#f6726a',
              stop: 4646,
            },
          ],
          steps: 3,
          colorStops: [],
          continuity: 'all',
          maxSteps: 5,
        },
      },
    },
    query: {
      query: '',
      language: 'kuery',
    },
    filters: [],
    datasourceStates: {
      formBased: {
        layers: {
          '4153c826-5f82-4fb5-942b-5947250e8b58': {
            columns: {
              '6ffc4622-070d-45ac-ba12-5089f2992217': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: {
                  // @ts-expect-error
                  emptyAsNull: true,
                },
              },
            },
            columnOrder: ['6ffc4622-070d-45ac-ba12-5089f2992217'],
            incompleteColumns: {},
          },
        },
      },
      indexpattern: {
        layers: {},
      },
      textBased: {
        layers: {},
      },
    },
    internalReferences: [],
    adHocDataViews: {},
  },
  title: 'default color by value palette',
  version: LENS_ITEM_LATEST_VERSION,
  visualizationType: 'lnsMetric',
  references: [
    {
      type: 'index-pattern',
      id: 'd3d7af60-4c81-11e8-b3d7-01146121b73d',
      name: 'indexpattern-datasource-layer-4153c826-5f82-4fb5-942b-5947250e8b58',
    },
  ],
};

export const selectorColorByValueAttributes: LensAttributes = {
  description: '',
  state: {
    visualization: {
      layerId: '4153c826-5f82-4fb5-942b-5947250e8b58',
      layerType: 'data',
      metricAccessor: '6ffc4622-070d-45ac-ba12-5089f2992217',
      secondaryTrend: {
        type: 'none',
      },
      secondaryNameVisibility: 'before',
      palette: {
        type: 'palette',
        name: 'temperature',
        params: {
          name: 'temperature',
          reverse: false,
          rangeType: 'number',
          rangeMin: 0,
          rangeMax: null,
          progression: 'fixed',
          // incorrect stops - set to lower bound values
          stops: [
            {
              color: '#61a2ff',
              stop: 0,
            },
            {
              color: '#ebeff5',
              stop: 1548.66,
            },
            {
              color: '#f6726a',
              stop: 3097.33,
            },
          ],
          steps: 3,
          continuity: 'above',
          maxSteps: 5,
        },
      },
    },
    query: {
      query: '',
      language: 'kuery',
    },
    filters: [],
    datasourceStates: {
      formBased: {
        layers: {
          '4153c826-5f82-4fb5-942b-5947250e8b58': {
            columns: {
              '6ffc4622-070d-45ac-ba12-5089f2992217': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: {
                  // @ts-expect-error
                  emptyAsNull: true,
                },
              },
            },
            columnOrder: ['6ffc4622-070d-45ac-ba12-5089f2992217'],
            incompleteColumns: {},
          },
        },
      },
      indexpattern: {
        layers: {},
      },
      textBased: {
        layers: {},
      },
    },
    internalReferences: [],
    adHocDataViews: {},
  },
  title: 'testing color by value palette',
  version: LENS_ITEM_LATEST_VERSION,
  visualizationType: 'lnsMetric',
  references: [
    {
      type: 'index-pattern',
      id: 'd3d7af60-4c81-11e8-b3d7-01146121b73d',
      name: 'indexpattern-datasource-layer-4153c826-5f82-4fb5-942b-5947250e8b58',
    },
  ],
};

export const dynamicColorsMetricAttributes: LensAttributes = {
  description: 'Metric - dynamic colors',
  state: {
    visualization: {
      layerId: 'e016676a-c659-4af1-bd71-52a1e5fb37f7',
      layerType: 'data',
      metricAccessor: 'd8ef3452-490c-45e3-9505-e44b562b9f1d',
      breakdownByAccessor: 'd3c6a135-31a8-4dc0-b7a2-027ac433333c',
      palette: {
        name: 'custom',
        type: 'palette',
        params: {
          steps: 3,
          name: 'custom',
          reverse: false,
          rangeType: 'number',
          rangeMin: null,
          rangeMax: null,
          progression: 'fixed',
          stops: [
            {
              color: '#24c292',
              stop: 414.66,
            },
            {
              color: '#fcd883',
              stop: 537.31,
            },
            {
              color: '#f6726a',
              stop: 660,
            },
          ],
          colorStops: [
            {
              color: '#24c292',
              stop: null,
            },
            {
              color: '#fcd883',
              stop: 414.66,
            },
            {
              color: '#f6726a',
              stop: 537.31,
            },
          ],
          continuity: 'all',
          maxSteps: 5,
        },
      },
      secondaryTrend: {
        type: 'none',
      },
      secondaryNameVisibility: 'before',
    },
    query: {
      query: '',
      language: 'kuery',
    },
    filters: [],
    datasourceStates: {
      formBased: {
        layers: {
          'e016676a-c659-4af1-bd71-52a1e5fb37f7': {
            columns: {
              'd3c6a135-31a8-4dc0-b7a2-027ac433333c': {
                label: 'Top 3 values of extension.keyword',
                dataType: 'string',
                operationType: 'terms',
                sourceField: 'extension.keyword',
                isBucketed: true,
                params: {
                  // @ts-expect-error
                  size: 3,
                  orderBy: {
                    type: 'column',
                    columnId: 'd8ef3452-490c-45e3-9505-e44b562b9f1d',
                  },
                  orderDirection: 'desc',
                  otherBucket: true,
                  missingBucket: false,
                  parentFormat: {
                    id: 'terms',
                  },
                  include: [],
                  exclude: [],
                  includeIsRegex: false,
                  excludeIsRegex: false,
                },
              },
              'd8ef3452-490c-45e3-9505-e44b562b9f1d': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: {
                  // @ts-expect-error
                  emptyAsNull: true,
                },
              },
            },
            columnOrder: [
              'd3c6a135-31a8-4dc0-b7a2-027ac433333c',
              'd8ef3452-490c-45e3-9505-e44b562b9f1d',
            ],
            incompleteColumns: {},
            sampling: 1,
          },
        },
      },
      // @ts-expect-error
      indexpattern: {
        layers: {},
      },
      textBased: {
        layers: {},
      },
    },
    internalReferences: [],
    adHocDataViews: {},
  },
  title: 'Metric - dynamic colors',
  version: LENS_ITEM_LATEST_VERSION,
  visualizationType: 'lnsMetric',
  references: [
    {
      type: 'index-pattern',
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'indexpattern-datasource-layer-e016676a-c659-4af1-bd71-52a1e5fb37f7',
    },
  ],
} satisfies LensAttributes;

/**
 * Metric built in the Lens editor: count by the top values of agent.keyword, Panel color with one
 * band >= 2000, open above. The editor stores the data max at edit time (3447) as the band stop.
 */
export const singleBandMetricAttributes: LensAttributes = {
  description: '',
  visualizationType: 'lnsMetric',
  state: {
    visualization: {
      layerId: '9654c301-d7a2-49c1-9d6c-67e217fd5142',
      layerType: 'data',
      titlesTextAlign: 'left',
      primaryPosition: 'bottom',
      primaryAlign: 'right',
      secondaryAlign: 'right',
      density: 'default',
      palette: {
        name: 'custom',
        type: 'palette',
        params: {
          steps: 3,
          name: 'custom',
          reverse: false,
          rangeType: 'number',
          rangeMin: 2000,
          rangeMax: Infinity,
          progression: 'fixed',
          stops: [{ color: '#24c292', stop: 3447 }],
          colorStops: [{ color: '#24c292', stop: 2000 }],
          continuity: 'above',
        },
      },
      breakdownByAccessor: '5a77293e-7098-41d8-be7e-3106c0ca3ab3',
      metricAccessor: '4d6010d3-152a-44a5-bc2f-fc0b9c2cbc4e',
      applyColorTo: 'background',
    },
    query: { query: '', language: 'kuery' },
    filters: [],
    // Lens still saves the empty legacy `indexpattern` datasource, which the type omits
    datasourceStates: {
      formBased: {
        layers: {
          '9654c301-d7a2-49c1-9d6c-67e217fd5142': {
            columns: {
              '5a77293e-7098-41d8-be7e-3106c0ca3ab3': {
                label: 'Top 9 values of agent.keyword',
                dataType: 'string',
                operationType: 'terms',
                sourceField: 'agent.keyword',
                isBucketed: true,
                params: {
                  size: 9,
                  orderBy: { type: 'column', columnId: '4d6010d3-152a-44a5-bc2f-fc0b9c2cbc4e' },
                  orderDirection: 'desc',
                  otherBucket: true,
                  missingBucket: false,
                  parentFormat: { id: 'terms' },
                  include: [],
                  exclude: [],
                  includeIsRegex: false,
                  excludeIsRegex: false,
                },
              } as TermsIndexPatternColumn,
              '4d6010d3-152a-44a5-bc2f-fc0b9c2cbc4e': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: { emptyAsNull: true },
              } as CountIndexPatternColumn,
            },
            columnOrder: [
              '5a77293e-7098-41d8-be7e-3106c0ca3ab3',
              '4d6010d3-152a-44a5-bc2f-fc0b9c2cbc4e',
            ],
            sampling: 1,
            ignoreGlobalFilters: false,
            incompleteColumns: {},
          },
        },
      },
      indexpattern: { layers: {} },
      textBased: { layers: {} },
    } as StructuredDatasourceStates,
    internalReferences: [],
    adHocDataViews: {},
  },
  title: '[304114] UI-created single band above',
  version: 3,
  references: [
    {
      type: 'index-pattern',
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'indexpattern-datasource-layer-9654c301-d7a2-49c1-9d6c-67e217fd5142',
    },
  ],
};

/**
 * Palettes of the same metric with one band from 2000 to 3000, and one band <= 3000, open below
 */
export const singleBandMetricPalettes = {
  none: {
    steps: 3,
    name: 'custom',
    reverse: false,
    rangeType: 'number',
    rangeMin: 2000,
    rangeMax: 3000,
    progression: 'fixed',
    stops: [{ color: '#24c292', stop: 3447 }],
    colorStops: [{ color: '#24c292', stop: 2000 }],
    continuity: 'none',
  },
  below: {
    steps: 3,
    name: 'custom',
    reverse: false,
    rangeType: 'number',
    rangeMin: -Infinity,
    rangeMax: 3000,
    progression: 'fixed',
    stops: [{ color: '#24c292', stop: 3447 }],
    colorStops: [{ color: '#24c292', stop: -Infinity }],
    continuity: 'below',
  },
} satisfies Record<'none' | 'below', CustomPaletteParams>;

/**
 * TSVB metric with one background color rule (>= 1000) and no base color, converted to Lens
 */
export const tsvbSingleRuleMetricAttributes: LensAttributes = {
  description: '',
  visualizationType: 'lnsMetric',
  state: {
    visualization: {
      layerId: '70c978d5-ee2b-4e77-b0a6-44838f9b3c10',
      layerType: 'data',
      density: 'default',
      metricAccessor: '6bff5d56-a6c3-422c-b9d6-ed831dc032cb',
      palette: {
        name: 'custom',
        params: {
          continuity: 'above',
          maxSteps: 5,
          name: 'custom',
          progression: 'fixed',
          rangeMax: Infinity,
          rangeMin: 1000,
          rangeType: 'number',
          reverse: false,
          colorStops: [{ color: '#24c292', stop: 1000 }],
          steps: 2,
          stops: [{ color: '#24c292', stop: Infinity }],
        },
        type: 'palette',
      },
      applyColorTo: 'background',
    },
    query: { query: '', language: 'kuery' },
    filters: [],
    // Lens still saves the empty legacy `indexpattern` datasource, which the type omits
    datasourceStates: {
      formBased: {
        layers: {
          '70c978d5-ee2b-4e77-b0a6-44838f9b3c10': {
            ignoreGlobalFilters: false,
            columns: {
              '6bff5d56-a6c3-422c-b9d6-ed831dc032cb': {
                label: 'Count of records',
                dataType: 'number',
                operationType: 'count',
                isBucketed: false,
                sourceField: '___records___',
                params: { emptyAsNull: true },
              } as CountIndexPatternColumn,
            },
            columnOrder: ['6bff5d56-a6c3-422c-b9d6-ed831dc032cb'],
            incompleteColumns: {},
          },
        },
      },
      indexpattern: { layers: {} },
      textBased: { layers: {} },
    } as StructuredDatasourceStates,
    internalReferences: [],
    adHocDataViews: {},
  },
  title: '[304114] UI-created TSVB converted (library)',
  version: 3,
  references: [
    {
      type: 'index-pattern',
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'indexpattern-datasource-layer-70c978d5-ee2b-4e77-b0a6-44838f9b3c10',
    },
  ],
};
