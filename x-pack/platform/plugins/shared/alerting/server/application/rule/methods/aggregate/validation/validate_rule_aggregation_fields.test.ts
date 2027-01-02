/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AggregationsAggregationContainer } from '@elastic/elasticsearch/lib/api/types';
import { getRuleTagsAggregation } from '../../../../../../common';
import { defaultRuleAggregationFactory } from '..';

import { validateRuleAggregationFields } from './validate_rule_aggregation_fields';

describe('validateAggregationTerms', () => {
  it('should allow for simple valid aggregations', () => {
    expect(() => {
      validateRuleAggregationFields({
        name1: {
          terms: {
            field: 'alert.attributes.lastRun.outcome',
          },
        },
        name2: {
          terms: {
            field: 'alert.attributes.tags',
          },
        },
      });
    }).not.toThrow();
  });

  it('should allow for nested valid aggregations', () => {
    expect(() => {
      validateRuleAggregationFields({
        name1: {
          terms: {
            field: 'alert.attributes.executionStatus.status',
          },
          aggs: {
            nestedAggs: {
              terms: {
                field: 'alert.attributes.snoozeSchedule',
              },
              aggs: {
                anotherNestedAgg: {
                  terms: {
                    field: 'alert.attributes.alertTypeId',
                  },
                },
              },
            },
          },
        },
      });
    }).not.toThrow();
  });

  it('should allow for nested valid aggregations with root level aggs', () => {
    expect(() => {
      validateRuleAggregationFields({
        name1: {
          composite: {
            sources: [
              {
                tags: {
                  terms: {
                    field: 'alert.attributes.tags',
                    order: 'asc' as const,
                  },
                },
              },
            ],
          },
          terms: {
            field: 'alert.attributes.muteAll',
          },
          aggs: {
            nestedAggs: {
              nested: {
                path: 'alert.attributes.snoozeSchedule',
              },
              terms: {
                field: 'alert.attributes.enabled',
              },
              aggs: {
                nestedAggsAgain: {
                  terms: {
                    field: 'alert.attributes.executionStatus.status',
                  },
                },
              },
            },
          },
        },
      } as unknown as Record<string, AggregationsAggregationContainer>);
    }).not.toThrow();
  });

  it('should allow for default and tags aggregations', () => {
    expect(() => validateRuleAggregationFields(defaultRuleAggregationFactory())).not.toThrow();
    expect(() => validateRuleAggregationFields(getRuleTagsAggregation())).not.toThrow();
  });

  it('should throw for simple aggregation with invalid fields', () => {
    expect(() => {
      validateRuleAggregationFields({
        name1: {
          terms: {
            field: 'alert.attributes.apiKey',
          },
        },
        name2: {
          terms: {
            field: 'foo.attributes.bar1',
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.apiKey"`);

    expect(() => {
      validateRuleAggregationFields({
        name1: {
          terms: {
            field: 'alert.attributes.bar',
          },
        },
        name2: {
          terms: {
            field: 'alert.attributes.consumer',
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.bar"`);
  });

  it('should throw for nested aggregations with invalid fields', () => {
    expect(() => {
      validateRuleAggregationFields({
        name1: {
          terms: {
            field: 'alert.attributes.apiKey',
          },
          aggs: {
            nestedAggs: {
              terms: {
                field: 'foo.attributes.bar1',
              },
              aggs: {
                anotherNestedAgg: {
                  terms: {
                    field: 'foo.attributes.bar2',
                  },
                },
              },
            },
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.apiKey"`);

    expect(() => {
      validateRuleAggregationFields({
        name1: {
          terms: {
            field: 'alert.attributes.snoozeSchedule',
          },
          aggs: {
            nestedAggs: {
              terms: {
                field: 'alert.attributes.enabled',
              },
              aggs: {
                anotherNestedAgg: {
                  terms: {
                    field: 'alert.attributes.consumer',
                  },
                },
              },
            },
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.consumer"`);
  });

  it('should throw for both aggs and aggregations at the same nesting level with invalid fields', () => {
    expect(() => {
      validateRuleAggregationFields({
        name1: {
          terms: {
            field: 'alert.attributes.snoozeSchedule',
          },
          aggs: {
            nestedAggs1: {
              terms: {
                field: 'alert.attributes.enabled',
              },
            },
          },
          aggregations: {
            nestedAggs2: {
              terms: {
                field: 'alert.attributes.consumer',
              },
            },
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.consumer"`);

    expect(() => {
      validateRuleAggregationFields({
        name1: {
          terms: {
            field: 'alert.attributes.snoozeSchedule',
          },
          aggs: {
            nestedAggs1: {
              terms: {
                field: 'alert.attributes.consumer',
              },
            },
          },
          aggregations: {
            nestedAggs2: {
              terms: {
                field: 'alert.attributes.enabled',
              },
            },
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.consumer"`);
  });

  it('should throw for nested aggregations with invalid root level aggs types', () => {
    expect(() => {
      validateRuleAggregationFields({
        name1: {
          cardinality: {
            field: 'alert.attributes.muteAll',
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation type: cardinality"`);

    expect(() => {
      validateRuleAggregationFields({
        name1: {
          aggs: {
            nestedAggs: {
              terms: {
                field: 'alert.attributes.executionStatus.status',
              },
              avg: {
                field: 'alert.attributes.executionStatus.status',
              },
            },
          },
          max: {
            field: 'alert.attributes.executionStatus.status',
          },
          cardinality: {
            field: 'alert.attributes.executionStatus.status',
          },
        },
      } as unknown as Record<string, AggregationsAggregationContainer>);
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation type: max"`);
  });

  it('should throw for invalid multi_terms aggregations', () => {
    expect(() => {
      validateRuleAggregationFields({
        name1: {
          multi_terms: {
            terms: [{ field: 'foo.attributes.bar' }, { field: 'alert.attributes.apiKey' }],
          },
          aggs: {
            nestedAggs: {
              multi_terms: {
                terms: [{ field: 'foo.attributes.bar2' }, { field: 'foo.attributes.bar3' }],
              },
            },
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation type: multi_terms"`);

    expect(() => {
      validateRuleAggregationFields({
        name1: {
          multi_terms: {
            terms: [{ field: 'foo.attributes.bar' }, { field: 'foo.attributes.bar1' }],
          },
          aggs: {
            nestedAggs: {
              multi_terms: {
                terms: [{ field: 'alert.attributes.consumer' }, { field: 'foo.attributes.bar3' }],
              },
            },
          },
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation type: multi_terms"`);
  });

  describe('params fields', () => {
    it('should allow any params field in terms aggregations', () => {
      expect(() => {
        validateRuleAggregationFields({
          name1: {
            terms: {
              field: 'alert.attributes.params.severity',
            },
          },
          name2: {
            terms: {
              field: 'alert.attributes.params.type',
            },
          },
          name3: {
            terms: {
              field: 'alert.attributes.params.threat.tactic.id',
            },
          },
          name4: {
            terms: {
              field: 'alert.attributes.params.immutable',
            },
          },
        });
      }).not.toThrow();
    });

    it('should allow any params field in nested aggregations', () => {
      expect(() => {
        validateRuleAggregationFields({
          name1: {
            terms: {
              field: 'alert.attributes.enabled',
            },
            aggs: {
              nestedAggs: {
                terms: {
                  field: 'alert.attributes.params.severity',
                },
                aggregations: {
                  anotherNestedAgg: {
                    terms: {
                      field: 'alert.attributes.params.threat.tactic.id',
                    },
                  },
                },
              },
            },
          },
        });
      }).not.toThrow();
    });

    it('should allow any params field in composite sources', () => {
      expect(() => {
        validateRuleAggregationFields({
          name1: {
            composite: {
              sources: [
                { severity: { terms: { field: 'alert.attributes.params.severity' } } },
                { type: { terms: { field: 'alert.attributes.params.type' } } },
              ],
            },
          },
        });
      }).not.toThrow();
    });

    it('should throw for the params root and an empty params suffix', () => {
      expect(() => {
        validateRuleAggregationFields({
          name1: {
            terms: {
              field: 'alert.attributes.params',
            },
          },
        });
      }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.params"`);

      expect(() => {
        validateRuleAggregationFields({
          name1: {
            terms: {
              field: 'alert.attributes.params.',
            },
          },
        });
      }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.params."`);
    });

    it('should throw for fields that only share the params prefix', () => {
      expect(() => {
        validateRuleAggregationFields({
          name1: {
            terms: {
              field: 'alert.attributes.paramsX',
            },
          },
        });
      }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation term: alert.attributes.paramsX"`);
    });

    it.each([
      'alert.attributes.apiKey',
      'alert.attributes.apiKeyOwner',
      'alert.attributes.consumer',
      'alert.attributes.createdBy',
    ])('should still throw for %s next to params fields', (field) => {
      expect(() => {
        validateRuleAggregationFields({
          name1: {
            terms: {
              field: 'alert.attributes.params.severity',
            },
            aggs: {
              nestedAggs: {
                terms: {
                  field,
                },
              },
            },
          },
        });
      }).toThrow(`Invalid aggregation term: ${field}`);
    });

    it('should still throw for invalid aggregation types on params fields', () => {
      expect(() => {
        validateRuleAggregationFields({
          name1: {
            cardinality: {
              field: 'alert.attributes.params.severity',
            },
          },
        });
      }).toThrowErrorMatchingInlineSnapshot(`"Invalid aggregation type: cardinality"`);
    });
  });
});
