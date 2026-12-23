# 185 — Persistent Floating Drawing Identity

**Status:** Implemented; awaiting review. **Scope:** OpenDoc model and DOCX round trip.

## Identity

`AnchoredDrawing.persistent_id` is an optional canonical, lowercase RFC 4122 UUID v4.
It is independent of the model's `NodeId`: the latter remains the editing/runtime key,
while the UUID follows the logical floating drawing through export and import. UUIDs are
minted with `getrandom 0.2.17`; native builds use the operating-system provider and the
browser WASM build uses the crate's `js` feature (Web Crypto). Entropy failure refuses the
operation that needs to mint an identity.

New floating pictures, newly floated inline pictures, imported legacy floats, and cloned
floating pictures receive fresh IDs. Move and resize operations preserve the field. A
floating drawing with no ID in an in-memory legacy model remains readable and can be
exported without claiming an identity it does not have.

## DOCX extension

The ID is carried directly under the drawing's `wp:docPr`:

```xml
<wp:docPr id="1" name="Picture 1">
  <a:extLst>
    <a:ext uri="{B1A6C9D4-7F32-4E8A-9D61-0C5E2A74F813}"
           xmlns:opendoc="urn:casualoffice:opendoc:drawing-identity:v1">
      <opendoc:persistentId value="123e4567-e89b-42d3-a456-426614174000"/>
    </a:ext>
  </a:extLst>
</wp:docPr>
```

Import resolves the extension element by namespace URI and local name, not by prefix,
and validates UUID v4 syntax/version/variant. Missing metadata receives a fresh UUID on
import. Malformed metadata is reported and replaced with a new UUID. Duplicate valid IDs
in the imported document are rejected as ambiguous. `wp:docPr@id`, relationship IDs, media
part names, and frontend metadata are not identity sources.

An editor that strips this extension has removed the link to the prior identity. On import,
OpenDoc assigns a new identity; it does not claim that the old identity survived. Consumers
that need to authenticate QR content still must validate the image payload independently.

## Host metadata

The WASM `objectOrder()` entry includes `persistentId` for an anchored drawing when present.
`insertQr` returns that value from the engine-owned object metadata. The host may retain it
as a reference, but it is never accepted as authority for import or identity assignment.
