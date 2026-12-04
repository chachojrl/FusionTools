// Generador mínimo de .docx (WordprocessingML) sin dependencias, sobre el zip de xlsx.js.
// Bloques: { h1|h2|h3: texto } · { p: texto | [runs] } · { bullets: [texto] } · { table: { head, rows, widths? } }
// · { kv: [[clave, valor]] } · { code: texto } · { note: texto } · { pagebreak: true } · { toc: true }
// Celda: texto o { t, fill: 'RRGGBB', b: true }. Run: texto o { t, b, i, color }.
import { zip } from './xlsx.js';

const x = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const FONT = 'Arial';
const PAGE_W = 11906, MARGIN = 1134, TEXT_W = PAGE_W - 2 * MARGIN; // A4, márgenes 2 cm

function run(r, base = {}) {
  const o = typeof r === 'object' && r ? { ...base, ...r } : { ...base, t: r };
  const pr = [o.mono ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : '', o.b ? '<w:b/>' : '', o.i ? '<w:i/>' : '', o.color ? `<w:color w:val="${o.color}"/>` : '', o.sz ? `<w:sz w:val="${o.sz}"/>` : ''].join(''); // orden del esquema
  const lines = String(o.t ?? '').split('\n');
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${lines.map((l, i) => `${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${x(l)}</w:t>`).join('')}</w:r>`;
}
const para = (content, { style, align, keep, spacing } = {}) => {
  const pr = [style ? `<w:pStyle w:val="${style}"/>` : '', keep ? '<w:keepNext/>' : '', spacing || '', align ? `<w:jc w:val="${align}"/>` : ''].join('');
  return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}${content}</w:p>`;
};
const runs = (v, base) => (Array.isArray(v) ? v.map((r) => run(r, base)).join('') : run(v, base));

function cell(c, w, { head = false, fill = null } = {}) {
  const o = typeof c === 'object' && c && !Array.isArray(c) ? c : { t: c };
  const shade = o.fill || fill;
  return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}</w:tcPr>${para(run({ t: o.t ?? '', b: head || o.b, color: o.color }), { style: 'TableText' })}</w:tc>`;
}
function table(head, rows, widths, { kv = false } = {}) {
  const n = Math.max(head?.length || 0, ...rows.map((r) => r.length), 1);
  let ws = widths;
  if (!ws) {
    const len = Array.from({ length: n }, (_, i) => Math.min(40, Math.max(4, String(head?.[i] ?? '').length, ...rows.map((r) => String((typeof r[i] === 'object' ? r[i]?.t : r[i]) ?? '').length))));
    const tot = len.reduce((a, b) => a + b, 0);
    ws = len.map((l) => l / tot);
  }
  const sum = ws.reduce((a, b) => a + b, 0);
  const tw = ws.map((w) => Math.round((w / sum) * TEXT_W));
  const grid = `<w:tblGrid>${tw.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;
  const hdr = head ? `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${head.map((h, i) => cell(h, tw[i], { head: true, fill: 'E0E0E0' })).join('')}</w:tr>` : '';
  const body = rows.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${Array.from({ length: n }, (_, i) => cell(r[i] ?? '', tw[i], kv && i === 0 ? { head: true, fill: 'F4F4F4' } : {})).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="FDTTable"/><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>${grid}${hdr}${body}</w:tbl>${para('', { spacing: '<w:spacing w:after="0"/>' })}`;
}

function block(b) {
  if (b.h1 != null) return para(run(b.h1), { style: 'Heading1', keep: true });
  if (b.h2 != null) return para(run(b.h2), { style: 'Heading2', keep: true });
  if (b.h3 != null) return para(run(b.h3), { style: 'Heading3', keep: true });
  if (b.p != null) return para(runs(b.p));
  if (b.note != null) return para(runs(b.note, { i: true, color: '525252' }));
  if (b.bullets) return b.bullets.map((t) => para(runs(t), { style: 'Bullet' })).join('');
  if (b.code != null) return para(run({ t: b.code, mono: true, sz: 17 }), { style: 'Code' });
  if (b.table) return b.table.rows.length ? table(b.table.head, b.table.rows, b.table.widths) : para(run({ t: 'Sin datos.', i: true, color: '6F6F6F' }));
  if (b.kv) return table(null, b.kv.filter(([, v]) => v != null && v !== ''), b.widths || [0.32, 0.68], { kv: true });
  if (b.pagebreak) return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  if (b.toc) return `<w:p><w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-2" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run({ t: 'Índice: en Word, clic derecho → Actualizar campo (o F9).', i: true, color: '6F6F6F' })}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
  if (b.title) return para(run({ t: b.title, sz: 52 }), { style: 'Title' }) + (b.subtitle ? para(run({ t: b.subtitle, sz: 28, color: '525252' })) : '');
  return '';
}

const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:eastAsia="${FONT}" w:cs="${FONT}"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="es-ES"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="2400" w:after="240"/></w:pPr><w:rPr><w:color w:val="161616"/><w:sz w:val="52"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="160"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:color w:val="0F62FE"/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="161616"/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="17"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/><w:ind w:left="360" w:hanging="200"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F4F4F4"/><w:spacing w:after="120" w:line="240" w:lineRule="auto"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TOC2"><w:name w:val="toc 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="40"/><w:ind w:left="240"/></w:pPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="FDTTable"><w:name w:val="FDT Table"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="C6C6C6"/><w:left w:val="single" w:sz="4" w:space="0" w:color="C6C6C6"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="C6C6C6"/><w:right w:val="single" w:sz="4" w:space="0" w:color="C6C6C6"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="C6C6C6"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="C6C6C6"/></w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

const hf = (tag, content) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${tag} ${W}>${content}</w:${tag}>`;
const fld = (instr) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/** doc: { title, author, header, footer, blocks } → Blob .docx */
export function docx(doc) {
  const body = doc.blocks.map(block).join('');
  const sect = `<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="${PAGE_W}" w:h="16838"/><w:pgMar w:top="1418" w:right="${MARGIN}" w:bottom="1418" w:left="${MARGIN}" w:header="567" w:footer="567" w:gutter="0"/><w:titlePg/></w:sectPr>`;
  const small = (t, extra = '') => `<w:p><w:pPr><w:jc w:val="${extra || 'left'}"/></w:pPr>${t}</w:p>`;
  const sm = (t) => run({ t, sz: 16, color: '6F6F6F' });
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return zip([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(doc.title)}</dc:title><dc:creator>${x(doc.author || '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>` },
    { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdT" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>` },
    { name: 'word/settings.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings ${W}><w:defaultTabStop w:val="708"/><w:updateFields w:val="true"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/header1.xml', data: hf('hdr', small(sm(doc.header || doc.title), 'right')) },
    { name: 'word/footer1.xml', data: hf('ftr', small(`${sm(`${doc.footer || ''}    Página `)}${fld('PAGE')}${sm(' de ')}${fld('NUMPAGES')}`, 'right')) },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}${sect}</w:body></w:document>` },
  ]);
}

/** Colores de estado para celdas */
export const FILL = { fail: 'FFD7D9', warn: 'FCF4D6', ok: 'DEFBE6', info: 'EDF5FF', skip: 'F4F4F4' };
