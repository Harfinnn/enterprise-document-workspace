//! Multi-line watermark text through the public DOCX import path.
//!
//! Word's `v:textpath@string` may carry a line break (VML renders `\n` as a
//! second line). Import keeps it as `\n` in the model so layout shapes one
//! multi-line block, while other control characters still fold to spaces.

use std::io::{Cursor, Write};

use casual_doc_import::{ImportConfig, ImportMode, import_package};
use casual_doc_model::v1::WatermarkContent;
use casual_doc_ooxml::{DocxPackage, PackageLimits};

const CONTENT_TYPES: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>"#;
const ROOT_RELS: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#;
const DOCUMENT_RELS: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>"#;
const DOCUMENT: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Body.</w:t></w:r></w:p><w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>"#;

fn header(textpath: &str) -> Vec<u8> {
    format!(
        r##"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:p><w:r><w:pict><v:shape id="PowerPlusWaterMarkObject1" type="#_x0000_t136" style="position:absolute;rotation:315" fillcolor="#c0c0c0"><v:textpath style="font-family:&quot;Calibri&quot;;font-size:1pt" {textpath}/></v:shape></w:pict></w:r></w:p></w:hdr>"##
    )
    .into_bytes()
}

fn zip_package(parts: &[(&str, &[u8])]) -> Vec<u8> {
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in parts {
        writer
            .start_file(
                *name,
                SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
            )
            .unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

fn imported_text(textpath: &str) -> String {
    let header = header(textpath);
    let bytes = zip_package(&[
        ("[Content_Types].xml", CONTENT_TYPES),
        ("_rels/.rels", ROOT_RELS),
        ("word/document.xml", DOCUMENT),
        ("word/_rels/document.xml.rels", DOCUMENT_RELS),
        ("word/header1.xml", &header),
    ]);
    let mut package = DocxPackage::open(&bytes, PackageLimits::default()).unwrap();
    let imported = import_package(
        &mut package,
        ImportConfig {
            mode: ImportMode::Semantic,
            ..ImportConfig::default()
        },
    )
    .unwrap();
    match &imported.document.definitions().sections[0]
        .watermark
        .as_ref()
        .expect("the watermark shape is lifted onto the section")
        .content
    {
        WatermarkContent::Text(text) => text.text.clone(),
        other => panic!("expected a text watermark, got {other:?}"),
    }
}

#[test]
fn an_authored_line_break_survives_import() {
    let text = imported_text(r#"string="CONTROLLED COPY&#10;{{DOWNLOADED_AT}}""#);
    assert_eq!(text, "CONTROLLED COPY\n{{DOWNLOADED_AT}}");
}

#[test]
fn crlf_normalizes_to_lf_and_other_controls_fold_to_spaces() {
    let text = imported_text(r#"string="ONE&#13;&#10;TWO&#9;THREE""#);
    assert_eq!(text, "ONE\nTWO THREE");
}
