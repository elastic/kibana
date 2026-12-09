/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as esKuery from '@kbn/es-query';
import type { SavedObjectTypeIdTuple } from '@kbn/core-saved-objects-common';
import type { ISavedObjectTypeRegistry } from '@kbn/core-saved-objects-server';
import {
  ALL_NAMESPACES_STRING,
  DEFAULT_NAMESPACE_STRING,
} from '@kbn/core-saved-objects-utils-server';
import { getProperty, type IndexMapping } from '@kbn/core-saved-objects-base-server-internal';
import type { estypes } from '@elastic/elasticsearch';
import { getReferencesFilter } from './references_filter';
import { matchesAclField } from '../../utils/acl_field';

type KueryNode = any;

/**
 * Gets the types based on the type. Uses mappings to support
 * null type (all types), a single type string or an array
 */
function getTypes(registry: ISavedObjectTypeRegistry, type?: string | string[]) {
  if (!type) {
    return registry.getAllTypes().map((registeredType) => registeredType.name);
  }
  return Array.isArray(type) ? type : [type];
}

/**
 * The `simple_query_string` field patterns that a search in all fields uses instead of `*`, which
 * would also find objects by their owner or grantees: the requested types' attributes, and every
 * core root field except the stored ACL. A document holds only its own type's attributes, and
 * `find` returns only the requested types, so the other types' fields could never match.
 */
function getAllFieldsExceptAcl(
  registry: ISavedObjectTypeRegistry,
  mappings: IndexMapping,
  types: string[]
): string[] {
  const typeFields = types.flatMap((type) => [type, `${type}.*`]);
  const rootFields = Object.entries(mappings.properties ?? {}).flatMap(([name, field]) => {
    if (registry.getType(name) || matchesAclField(name)) {
      return [];
    }
    const hasSubfields = 'properties' in field || 'fields' in field;
    return hasSubfields ? [name, `${name}.*`] : [name];
  });
  return [...typeFields, ...rootFields];
}

/**
 *  Get the field params based on the types, searchFields, and rootSearchFields
 */
function getSimpleQueryStringTypeFields(
  registry: ISavedObjectTypeRegistry,
  mappings: IndexMapping,
  types: string[],
  searchFields: string[] = [],
  rootSearchFields: string[] = []
) {
  if (!searchFields.length && !rootSearchFields.length) {
    return {
      lenient: true,
      fields: getAllFieldsExceptAcl(registry, mappings, types),
    };
  }

  let fields = [...rootSearchFields];
  fields.forEach((field) => {
    if (field.indexOf('.') !== -1) {
      throw new Error(`rootSearchFields entry "${field}" is invalid: cannot contain "." character`);
    }
    // Elasticsearch removes a boost such as `^2` before it expands the field pattern.
    const [pattern] = field.split('^');
    if (matchesAclField(pattern)) {
      throw new Error(`rootSearchFields entry "${field}" is invalid: cannot search the ACL`);
    }
  });

  for (const field of searchFields) {
    fields = fields.concat(types.map((prefix) => `${prefix}.${field}`));
  }

  return { fields };
}

/**
 *  Gets the clause that will filter for the type in the namespace.
 *  Some types are namespace agnostic, so they must be treated differently.
 */
function getClauseForType(
  registry: ISavedObjectTypeRegistry,
  namespaces: string[] = [DEFAULT_NAMESPACE_STRING],
  type: string
) {
  if (namespaces.length === 0) {
    throw new Error('cannot specify empty namespaces array');
  }
  const searchAcrossAllNamespaces = namespaces.includes(ALL_NAMESPACES_STRING);

  if (registry.isMultiNamespace(type)) {
    const typeFilterClause = { term: { type } };

    const namespacesFilterClause = {
      terms: { namespaces: [...namespaces, ALL_NAMESPACES_STRING] },
    };

    const must = searchAcrossAllNamespaces
      ? [typeFilterClause]
      : [typeFilterClause, namespacesFilterClause];

    return {
      bool: {
        must,
        must_not: [{ exists: { field: 'namespace' } }],
      },
    };
  } else if (registry.isSingleNamespace(type)) {
    const should: Array<Record<string, any>> = [];
    const eligibleNamespaces = namespaces.filter((x) => x !== DEFAULT_NAMESPACE_STRING);
    if (eligibleNamespaces.length > 0 && !searchAcrossAllNamespaces) {
      should.push({ terms: { namespace: eligibleNamespaces } });
    }
    if (namespaces.includes(DEFAULT_NAMESPACE_STRING)) {
      should.push({ bool: { must_not: [{ exists: { field: 'namespace' } }] } });
    }

    const shouldClauseProps =
      should.length > 0
        ? {
            should,
            minimum_should_match: 1,
          }
        : {};

    return {
      bool: {
        must: [{ term: { type } }],
        ...shouldClauseProps,
        must_not: [{ exists: { field: 'namespaces' } }],
      },
    };
  }
  // isNamespaceAgnostic
  return {
    bool: {
      must: [{ term: { type } }],
      must_not: [{ exists: { field: 'namespace' } }, { exists: { field: 'namespaces' } }],
    },
  };
}

export type SearchOperator = 'AND' | 'OR';

interface QueryParams {
  registry: ISavedObjectTypeRegistry;
  namespaces?: string[];
  type?: string | string[];
  typeToNamespacesMap?: Map<string, string[] | undefined>;
  /**
   * The object-level security (OLS) clause of each type that enforces OLS. A type without one is
   * not restricted.
   */
  olsFiltersByType?: ReadonlyMap<string, estypes.QueryDslQueryContainer>;
  search?: string;
  defaultSearchOperator?: SearchOperator;
  searchFields?: string[];
  rootSearchFields?: string[];
  hasReference?: SavedObjectTypeIdTuple | SavedObjectTypeIdTuple[];
  hasReferenceOperator?: SearchOperator;
  hasNoReference?: SavedObjectTypeIdTuple | SavedObjectTypeIdTuple[];
  hasNoReferenceOperator?: SearchOperator;
  kueryNode?: KueryNode;
  mappings: IndexMapping;
}

// A de-duplicated set of namespaces makes for a more efficient query.
const uniqNamespaces = (namespacesToNormalize?: string[]) =>
  namespacesToNormalize ? Array.from(new Set(namespacesToNormalize)) : undefined;

const toArray = (val: unknown) => {
  if (typeof val === 'undefined') {
    return val;
  }
  return !Array.isArray(val) ? [val] : val;
};

export function getNamespacesBoolFilter({
  namespaces,
  registry,
  types,
  typeToNamespacesMap,
  olsFiltersByType,
}: Pick<QueryParams, 'namespaces' | 'registry' | 'typeToNamespacesMap' | 'olsFiltersByType'> & {
  types: string[];
}): NamespacesBoolFilter {
  return {
    bool: {
      should: types.map((shouldType) => {
        const deduplicatedNamespaces = uniqNamespaces(
          typeToNamespacesMap ? typeToNamespacesMap.get(shouldType) : namespaces
        );
        const clause = getClauseForType(registry, deduplicatedNamespaces, shouldType);
        const olsFilter = olsFiltersByType?.get(shouldType);
        return olsFilter ? { bool: { filter: [clause, olsFilter] } } : clause;
      }),
      minimum_should_match: 1,
    },
  };
}

export interface NamespacesBoolFilter {
  bool: { should: estypes.QueryDslQueryContainer[]; minimum_should_match: number };
}

/**
 *  Get the "query" related keys for the search body
 */
export function getQueryParams({
  registry,
  namespaces,
  type,
  typeToNamespacesMap,
  olsFiltersByType,
  search,
  searchFields: searchFieldsParam = [],
  rootSearchFields,
  defaultSearchOperator,
  hasReference,
  hasReferenceOperator,
  hasNoReference,
  hasNoReferenceOperator,
  kueryNode,
  mappings,
}: QueryParams) {
  const types = getTypes(
    registry,
    typeToNamespacesMap ? Array.from(typeToNamespacesMap.keys()) : type
  );

  hasReference = toArray(hasReference);
  hasNoReference = toArray(hasNoReference);

  const bool: any = {
    filter: [
      ...(kueryNode != null ? [esKuery.toElasticsearchQuery(kueryNode)] : []),
      ...(hasReference?.length
        ? [
            getReferencesFilter({
              references: hasReference,
              operator: hasReferenceOperator,
            }),
          ]
        : []),
      ...(hasNoReference?.length
        ? [
            getReferencesFilter({
              references: hasNoReference,
              operator: hasNoReferenceOperator,
              must: false,
            }),
          ]
        : []),
      getNamespacesBoolFilter({
        namespaces,
        registry,
        types,
        typeToNamespacesMap,
        olsFiltersByType,
      }),
    ],
  };

  if (search) {
    const useMatchPhrasePrefix = shouldUseMatchPhrasePrefix(search);
    const isSearchingInAllFields =
      searchFieldsParam.length === 0 ||
      (searchFieldsParam.length === 1 && searchFieldsParam[0] === '*');

    const { simpleQuerySearchFields, nestedQueryFields } = getFieldsByQueryType({
      searchFields: searchFieldsParam,
      types,
      mappings,
    });

    const useNestedStringClause = nestedQueryFields.size > 0;
    const useSimpleQueryStringClause = isSearchingInAllFields || simpleQuerySearchFields.length > 0;
    const useSimpleQueryStringClauseOnly = !useNestedStringClause && !useMatchPhrasePrefix;
    const useNestedStringClauseOnly = !useSimpleQueryStringClause && !useMatchPhrasePrefix;

    const simpleQueryStringClause = useSimpleQueryStringClause
      ? getSimpleQueryStringClause({
          registry,
          mappings,
          search,
          searchFields: simpleQuerySearchFields,
          types,
          rootSearchFields,
          defaultSearchOperator,
        })
      : [];

    const nestedStringClause = useNestedStringClause
      ? getNestedQueryStringClause({
          search,
          nestedFields: nestedQueryFields,
        })
      : [];

    const matchPhrasePrefixClause = useMatchPhrasePrefix
      ? getMatchPhrasePrefixClauses({
          search,
          searchFields: simpleQuerySearchFields,
          types,
          registry,
        })
      : [];

    if (useSimpleQueryStringClauseOnly) {
      bool.must = [...simpleQueryStringClause];
    } else if (useNestedStringClauseOnly) {
      bool.must = [...nestedStringClause];
    } else {
      bool.should = [
        ...simpleQueryStringClause,
        ...nestedStringClause,
        ...matchPhrasePrefixClause,
      ].filter(Boolean);
      bool.minimum_should_match = 1;
    }
  }

  return { query: { bool } };
}

// we only want to add match_phrase_prefix clauses
// if the search is a prefix search
const shouldUseMatchPhrasePrefix = (search: string): boolean => {
  return search.trim().endsWith('*');
};

const getMatchPhrasePrefixClauses = ({
  search,
  searchFields,
  registry,
  types,
}: {
  search: string;
  searchFields?: string[];
  types: string[];
  registry: ISavedObjectTypeRegistry;
}) => {
  // need to remove the prefix search operator
  const query = search.replace(/[*]$/, '');
  const mppFields = getMatchPhrasePrefixFields({ searchFields, types, registry });
  return mppFields.map(({ field, boost }) => {
    return {
      match_phrase_prefix: {
        [field]: {
          query,
          boost,
        },
      },
    };
  });
};

interface FieldWithBoost {
  field: string;
  boost?: number;
}

const getMatchPhrasePrefixFields = ({
  searchFields = [],
  types,
  registry,
}: {
  searchFields?: string[];
  types: string[];
  registry: ISavedObjectTypeRegistry;
}): FieldWithBoost[] => {
  const output: FieldWithBoost[] = [];

  searchFields = searchFields.filter((field) => field !== '*');
  let fields: string[];
  if (searchFields.length === 0) {
    fields = types.reduce((typeFields, type) => {
      const defaultSearchField = registry.getType(type)?.management?.defaultSearchField;
      if (defaultSearchField) {
        typeFields.push(`${type}.${defaultSearchField}`);
      }
      return typeFields;
    }, [] as string[]);
  } else {
    fields = [];
    for (const field of searchFields) {
      fields = fields.concat(types.map((type) => `${type}.${field}`));
    }
  }

  fields.forEach((rawField) => {
    const [field, rawBoost] = rawField.split('^');
    let boost: number = 1;
    if (rawBoost) {
      try {
        boost = parseInt(rawBoost, 10);
      } catch (e) {
        boost = 1;
      }
    }
    if (isNaN(boost)) {
      boost = 1;
    }
    output.push({
      field,
      boost,
    });
  });
  return output;
};

/**
 * Walks up the mapping hierarchy from the direct parent of the field toward the root
 * to find the nearest ancestor mapped as `nested`. The traversal depth is naturally
 * bounded by ES's `index.mapping.depth.limit` (default 20), so no explicit cap is needed.
 */
const findNestedAncestor = (
  mappings: IndexMapping,
  absoluteFieldPath: string
): string | undefined => {
  const segments = absoluteFieldPath.split('.');
  for (let depth = segments.length - 1; depth > 0; depth--) {
    const ancestorPath = segments.slice(0, depth).join('.');
    if (getProperty(mappings, ancestorPath)?.type === 'nested') {
      return ancestorPath;
    }
  }
  return undefined;
};

const getFieldsByQueryType = ({
  searchFields,
  types,
  mappings,
}: {
  searchFields: string[];
  types: string[];
  mappings: IndexMapping;
}): {
  simpleQuerySearchFields: string[];
  nestedQueryFields: Map<string, string[]>;
} => {
  const simpleQuerySearchFields: Set<string> = new Set();
  const nestedQueryFields: Map<string, string[]> = new Map();

  types.forEach((type) => {
    searchFields.forEach((searchField) => {
      const absoluteFieldPath = `${type}.${searchField}`;
      const nestedAncestorPath = findNestedAncestor(mappings, absoluteFieldPath);

      if (nestedAncestorPath) {
        nestedQueryFields.set(nestedAncestorPath, [
          ...(nestedQueryFields.get(nestedAncestorPath) || []),
          absoluteFieldPath,
        ]);
      } else {
        simpleQuerySearchFields.add(searchField);
      }
    });
  });

  return {
    simpleQuerySearchFields: Array.from(simpleQuerySearchFields.values()),
    nestedQueryFields,
  };
};

/**
 * Returns an array of clauses because there for each type we need to create a nested query
 */
const getNestedQueryStringClause = ({
  search,
  nestedFields,
}: {
  search: string;
  nestedFields: Map<string, string[]>;
}) => {
  if (nestedFields.size === 0) {
    return [];
  }

  return Array.from(nestedFields.entries()).map(([path, fields]) => {
    return {
      nested: {
        path,
        query: {
          simple_query_string: {
            query: search,
            fields,
          },
        },
      },
    };
  });
};

const getSimpleQueryStringClause = ({
  registry,
  mappings,
  search,
  types,
  searchFields,
  rootSearchFields,
  defaultSearchOperator,
}: {
  registry: ISavedObjectTypeRegistry;
  mappings: IndexMapping;
  search: string;
  types: string[];
  searchFields?: string[];
  rootSearchFields?: string[];
  defaultSearchOperator?: SearchOperator;
}) => {
  return [
    {
      simple_query_string: {
        query: search,
        ...getSimpleQueryStringTypeFields(
          registry,
          mappings,
          types,
          searchFields,
          rootSearchFields
        ),
        ...(defaultSearchOperator ? { default_operator: defaultSearchOperator } : {}),
      },
    },
  ];
};
