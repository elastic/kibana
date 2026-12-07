# @kbn/as-code-data-views-transforms

Transforms between stored Data View definitions and the as-code schema.

`getInlineDataViewId(spec)` synchronously identifies a classic inline Data View as
`inline-<sha256>`. Pass a stored `DataViewSpec`; convert an as-code definition with
`toStoredDataView` first. The function does not mutate the definition or assign its ID.

Identity includes the index pattern, time field, name, hidden-index setting, sorted
field exclusions, runtime fields, scripted fields, and field display settings.
An omitted time field differs from `@timestamp`. Missing/empty names default to the
index pattern; hidden indices default to false. Object key order, empty settings,
popularity, cached indexed fields, and local metadata such as IDs and versions do
not affect identity. Supply scripted fields in `spec.fields` when present;
`DataView.toMinimalSpec()` omits them.

The canonicalization is extracted from [#295658](https://github.com/elastic/kibana/pull/295658).
Fixed test vectors protect the ID contract: changing it can orphan saved filter
references. Use this helper only for classic inline views; saved, managed, and ES|QL
views retain their own identity rules.

This [#309164](https://github.com/elastic/kibana/issues/309164) POC adopts the helper in
Discover by-value panels and Lens as-code, replacing the form-based Lens ID generation from
[#281786](https://github.com/elastic/kibana/pull/281786). It also preserves field
exclusions and omitted time fields through Lens conversion. Discover assigns the ID
before hydrating a by-value panel's SearchSource, including panel filters without an
explicit Data View reference. Linked panels retain their stored IDs. Discover's full
lifecycle integration from #295658, Lens editor adoption, and reconciliation of existing
dashboard filter references remain follow-up work. This is not a migration of existing
UUIDs or earlier Lens as-code IDs.
