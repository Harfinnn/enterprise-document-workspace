// SPDX-License-Identifier: Apache-2.0

//! Regression test for QR placement inside signature table cells.
//!
//! When an `AnchoredDrawing` (such as a signing QR code) lives inside a table
//! cell (`w:tc`) and carries `HorizontalAnchor::Page` / `VerticalAnchor::Page`
//! with absolute page offsets, Microsoft Word interprets `wp:anchor` with
//! `layoutInCell="1"` relative to the cell instead of the page, displacing the
//! QR out of the cell (above the table).
//!
//! On export, page-relative anchors inside `w:tc` must be normalized to
//! cell-relative `column` / `paragraph` positioning while preserving the QR's
//! extent, `opendoc:persistentId`, internal image relationship, and table
//! structure. Body-level floating drawings outside tables remain unchanged.

use std::collections::BTreeMap;
use std::io::{Cursor, Read};

use casual_doc_export::export_document;
use casual_doc_model::NodeId;
use casual_doc_model::v1::{
    AnchorHorizontal, AnchorVertical, AnchoredDrawing, BlockNode, Definitions, Document,
    DrawingAnchor, Extent, GridColumn, HorizontalAnchor, HorizontalPosition, InlineNode, MediaId,
    MediaReference, Paragraph, ParagraphProperties, Run, RunProperties, Table, TableCell,
    TableCellProperties, TableProperties, TableRow, TableRowProperties, TableWidth, VerticalAnchor,
    VerticalPosition, WrapDistances, WrapMode,
};
use zip::ZipArchive;

const QR_PERSISTENT_ID: &str = "49339e14-ffdd-42c7-9956-39bfce87b8dc";
const BODY_PERSISTENT_ID: &str = "2f371ce6-a114-411d-b8c4-e14970e17fdf";
const QR_SIZE_EMU: i64 = 670_560;
const ABS_X_EMU: i64 = 4_434_840;
const ABS_Y_EMU: i64 = 8_862_060;
const BODY_X_EMU: i64 = 914_400;
const BODY_Y_EMU: i64 = 1_607_820;

const MINIMAL_PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
];

fn node_id(id: u128) -> NodeId {
    NodeId::new(id).expect("non-zero NodeId")
}

fn text_paragraph(id: u128, text: &str) -> BlockNode {
    BlockNode::Paragraph(Paragraph {
        id: node_id(id),
        properties: ParagraphProperties::default().into(),
        inlines: if text.is_empty() {
            vec![]
        } else {
            vec![InlineNode::Run(Run {
                id: node_id(id + 100),
                properties: RunProperties::default().into(),
                text: text.to_owned(),
            })]
        },
    })
}

fn qr_drawing(
    id: u128,
    media: MediaId,
    persistent_id: &str,
    x_emu: i64,
    y_emu: i64,
) -> InlineNode {
    InlineNode::AnchoredDrawing(Box::new(AnchoredDrawing {
        id: node_id(id),
        persistent_id: Some(persistent_id.to_owned()),
        media,
        extent: Extent {
            width_emu: QR_SIZE_EMU,
            height_emu: QR_SIZE_EMU,
        },
        anchor: DrawingAnchor {
            horizontal: AnchorHorizontal {
                relative_from: HorizontalAnchor::Page,
                position: HorizontalPosition::Offset(x_emu),
            },
            vertical: AnchorVertical {
                relative_from: VerticalAnchor::Page,
                position: VerticalPosition::Offset(y_emu),
            },
            wrap: WrapMode::Square,
            wrap_text: None,
            wrap_distances: WrapDistances::default(),
            behind_doc: false,
            wrap_polygon: None,
            allow_overlap: true,
        },
        descr: None,
        relative_height: Some(251_662_337),
        crop: None,
        opacity: None,
        hyperlink: None,
        border: None,
        flip_h: false,
        flip_v: false,
        rotation: None,
    }))
}

fn read_zip_text(bytes: &[u8], entry_name: &str) -> String {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).expect("valid DOCX zip");
    let mut entry = archive.by_name(entry_name).expect("entry exists in DOCX");
    let mut out = String::new();
    entry.read_to_string(&mut out).expect("UTF-8 XML entry");
    out
}

fn build_signature_table_document() -> (Document, BTreeMap<String, Vec<u8>>) {
    let mut defs = Definitions::default();
    let media_id = MediaId::new(node_id(500));
    let part_name = "word/media/qr-sign.png".to_owned();
    defs.media.insert(
        media_id,
        MediaReference {
            relationship_id: "rIdQr1".to_owned(),
            part_name: part_name.clone(),
            media_type: "image/png".to_owned(),
        },
    );

    let mut media_bytes = BTreeMap::new();
    media_bytes.insert(part_name, MINIMAL_PNG.to_vec());

    let table = BlockNode::Table(Box::new(Table {
        id: node_id(1),
        properties: TableProperties::default(),
        grid: vec![
            GridColumn { width_twips: Some(3006) },
            GridColumn { width_twips: Some(3018) },
        ],
        grid_change: None,
        rows: vec![
            TableRow {
                id: node_id(2),
                properties: TableRowProperties::default(),
                cells: vec![
                    TableCell {
                        id: node_id(3),
                        properties: TableCellProperties {
                            width: Some(TableWidth::dxa(3006)),
                            ..TableCellProperties::default()
                        },
                        blocks: vec![text_paragraph(10, "Pemohon")],
                    },
                    TableCell {
                        id: node_id(4),
                        properties: TableCellProperties {
                            width: Some(TableWidth::dxa(3018)),
                            ..TableCellProperties::default()
                        },
                        blocks: vec![text_paragraph(11, "Mengetahui")],
                    },
                ],
            },
            TableRow {
                id: node_id(5),
                properties: TableRowProperties::default(),
                cells: vec![
                    TableCell {
                        id: node_id(6),
                        properties: TableCellProperties {
                            width: Some(TableWidth::dxa(3006)),
                            ..TableCellProperties::default()
                        },
                        blocks: vec![text_paragraph(12, "")],
                    },
                    TableCell {
                        id: node_id(7),
                        properties: TableCellProperties {
                            width: Some(TableWidth::dxa(3018)),
                            ..TableCellProperties::default()
                        },
                        blocks: vec![BlockNode::Paragraph(Paragraph {
                            id: node_id(13),
                            properties: ParagraphProperties::default().into(),
                            inlines: vec![qr_drawing(
                                20,
                                media_id,
                                QR_PERSISTENT_ID,
                                ABS_X_EMU,
                                ABS_Y_EMU,
                            )],
                        })],
                    },
                ],
            },
        ],
    }));

    let body_float = BlockNode::Paragraph(Paragraph {
        id: node_id(30),
        properties: ParagraphProperties::default().into(),
        inlines: vec![qr_drawing(
            31,
            media_id,
            BODY_PERSISTENT_ID,
            BODY_X_EMU,
            BODY_Y_EMU,
        )],
    });

    let document = Document::new(node_id(1000), vec![table, body_float], defs)
        .expect("build signature table document");
    (document, media_bytes)
}

#[test]
fn table_cell_qr_does_not_export_absolute_page_coordinates() {
    let (document, media) = build_signature_table_document();
    let exported = export_document(&document, &media).expect("export DOCX");
    let doc_xml = read_zip_text(&exported.bytes, "word/document.xml");
    let rels_xml = read_zip_text(&exported.bytes, "word/_rels/document.xml.rels");

    // Extract the table XML and confirm both signature header cells remain intact.
    let tbl_start = doc_xml.find("<w:tbl>").expect("table present");
    let tbl_end = doc_xml.find("</w:tbl>").expect("table closing tag present") + "</w:tbl>".len();
    let tbl_xml = &doc_xml[tbl_start..tbl_end];
    assert!(tbl_xml.contains("Pemohon"));
    assert!(tbl_xml.contains("Mengetahui"));

    // The QR anchor must stay inside a <w:tc> cell inside the table.
    let qr_id_pos = tbl_xml
        .find(QR_PERSISTENT_ID)
        .expect("QR persistentId inside table");
    let anchor_start = tbl_xml[..qr_id_pos]
        .rfind("<wp:anchor ")
        .expect("wp:anchor start inside table");
    let anchor_end = qr_id_pos
        + tbl_xml[qr_id_pos..]
            .find("</wp:anchor>")
            .expect("wp:anchor end inside table")
        + "</wp:anchor>".len();
    let qr_anchor_xml = &tbl_xml[anchor_start..anchor_end];

    let before_anchor = &tbl_xml[..anchor_start];
    let last_tc_open = before_anchor.rfind("<w:tc>").expect("preceding <w:tc>");
    let last_tc_close = before_anchor.rfind("</w:tc>").unwrap_or(0);
    assert!(
        last_tc_open > last_tc_close,
        "QR wp:anchor must remain nested inside <w:tc>"
    );

    // Must NOT use absolute page coordinates inside the table cell.
    assert!(
        qr_anchor_xml.contains(r#"layoutInCell="1""#),
        "expected layoutInCell=\"1\" on table-cell QR anchor: {qr_anchor_xml}"
    );
    assert!(
        !qr_anchor_xml.contains(r#"relativeFrom="page""#),
        "table-cell QR anchor must not use relativeFrom=\"page\": {qr_anchor_xml}"
    );
    assert!(
        !qr_anchor_xml.contains(&ABS_X_EMU.to_string()),
        "table-cell QR anchor must not contain absolute page X offset: {qr_anchor_xml}"
    );
    assert!(
        !qr_anchor_xml.contains(&ABS_Y_EMU.to_string()),
        "table-cell QR anchor must not contain absolute page Y offset: {qr_anchor_xml}"
    );
    assert!(
        qr_anchor_xml.contains(
            r#"<wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH>"#
        ),
        "expected cell-column relative horizontal position: {qr_anchor_xml}"
    );
    assert!(
        qr_anchor_xml.contains(
            r#"<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>"#
        ),
        "expected paragraph relative vertical position: {qr_anchor_xml}"
    );

    // QR extent and relationship must stay intact.
    assert!(
        qr_anchor_xml.contains(&format!(
            r#"<wp:extent cx="{QR_SIZE_EMU}" cy="{QR_SIZE_EMU}"/>"#
        )),
        "QR extent must be preserved: {qr_anchor_xml}"
    );
    assert!(
        qr_anchor_xml.contains(r#"r:embed="rIdQr1""#),
        "QR image relationship embed id must be preserved: {qr_anchor_xml}"
    );
    assert!(
        rels_xml.contains(r#"Id="rIdQr1""#) && rels_xml.contains("media/qr-sign.png"),
        "QR relationship must exist in document.xml.rels: {rels_xml}"
    );

    // Body-level floating drawing outside the table must keep page positioning untouched.
    let body_after_tbl = &doc_xml[tbl_end..];
    assert!(body_after_tbl.contains(BODY_PERSISTENT_ID));
    assert!(body_after_tbl.contains(
        &format!(r#"<wp:positionH relativeFrom="page"><wp:posOffset>{BODY_X_EMU}</wp:posOffset></wp:positionH>"#)
    ));
    assert!(body_after_tbl.contains(
        &format!(r#"<wp:positionV relativeFrom="page"><wp:posOffset>{BODY_Y_EMU}</wp:posOffset></wp:positionV>"#)
    ));
}
