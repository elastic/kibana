# @kbn/object-id-compat

`legacyObjectId` reproduces IDs that Kibana stored with `object-hash` 3.0.0. This package runs only on the server. Do not use it for new ID formats or security decisions.

The old format includes type labels, sorted keys, and references to previously visited objects. The helper encodes plain records, arrays, dates, and their values without reading the inherited `__proto__` property. It writes each value directly to the hash and uses an explicit stack for nested data. The tests use fixed IDs from the old package.

The helper still requires SHA-1. Removing the package does not make these paths work on a system that blocks SHA-1. A different digest cannot reproduce the old IDs. Before changing the format, migrate stored keys and references or support both IDs during the upgrade.

## Where IDs must stay the same

| Consumer | What depends on the ID |
| --- | --- |
| Security detection rules | Event IDs prevent duplicate alerts. Instance IDs group suppressed alerts across rule runs. |
| Alerting v2 | Action group IDs link alerts to notification history and determine when to notify again. |
| Streams | Content packs and attachment links use these IDs as document keys. |
| Significant Events | Feature documents and rules use the digest as input to their existing UUIDs. |
| AI tools | Features store evidence IDs for ES\|QL view rows without an `_id`. |
| Evals | Dataset example IDs identify existing examples and prevent duplicates. |
| AI anonymization | Conversations can contain existing unsalted tokens. Salted tokens use HMAC-SHA256 and do not use this helper. |

## When corrected input changes an ID

Alert grouping and detection rules now treat inherited JavaScript properties as missing fields. If a rule previously used an inherited value, its suppression or notification history can reset. A real event field with the same name still counts.

ES|QL views now keep projected columns named `__proto__` as ordinary data. Evidence IDs for affected rows can change because earlier versions lost or misread the column.

## Where the old format was unnecessary

APM and UX request caches, the MCP tool cache, and APM connection statistics now use SHA-256. APM also writes SHA-256 version tags (ETags) when users save agent configurations. Agents can still report stored ETags from earlier releases. The first save after an upgrade changes the ETag even if the configuration stays the same.

The storage adapter updates the index template and mapping in place without reindexing. During a rolling upgrade, old and new nodes can repeatedly replace each other’s schema version. These extra updates stop once all nodes use the same version.

Security privilege notices use SHA-256 in the browser. A previously dismissed notice can reappear once after an upgrade. New dismissals still apply only to the same set of missing privileges.

Workspace builds, options lists, and log categories use serialized keys. Streamlang compares steps directly. The Attack Discovery callout has a fixed ID because users cannot dismiss it. Privilege monitoring now builds the matcher script directly because the old cache lasted for only one call.
