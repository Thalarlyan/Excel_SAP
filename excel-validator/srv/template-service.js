const cds = require('@sap/cds');
const ExcelJS = require('exceljs');

const norm = v => String(v ?? '').trim().toLowerCase();

// az exceljs cellaértékei lehetnek objektumok (képlet, rich text, hivatkozás)
function plain(v) {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return v.result;
    if (v.richText) return v.richText.map(r => r.text).join('');
    if ('text' in v) return v.text;
  }
  return v;
}

function checkCell(col, value) {
  const empty = value === null || value === undefined || value === '';
  if (empty) return col.required ? 'Kötelező mező' : null;
  switch (col.type) {
    case 'number':  if (isNaN(Number(value))) return 'Nem szám'; break;
    case 'integer': if (!Number.isInteger(Number(value))) return 'Nem egész szám'; break;
    case 'date':    if (!(value instanceof Date) && isNaN(Date.parse(value))) return 'Nem dátum'; break;
    case 'boolean': if (typeof value !== 'boolean' && !['true','false','0','1'].includes(norm(value))) return 'Nem logikai érték'; break;
  }
  if (col.regex && !new RegExp(col.regex).test(String(value))) return `Nem felel meg: ${col.regex}`;
  return null;
}

module.exports = class TemplateService extends cds.ApplicationService {
  init() {
    const { Templates, Uploads, UploadRows } = this.entities;

    // hibás regex ne kerülhessen mentésre
    this.before(['CREATE', 'UPDATE'], Templates, req => {
      for (const c of req.data.columns || []) {
        if (!c.regex) continue;
        if (c.regex.length > 300) return req.error(400, `Túl hosszú regex: ${c.header}`);
        try { new RegExp(c.regex); } catch { req.error(400, `Érvénytelen regex: ${c.header}`); }
      }
    });

    this.on('validateExcel', async req => {
      const { templateID, fileName, file } = req.data;
      const tpl = await SELECT.one.from(Templates, templateID).columns(t => {
        t`.*`, t.columns(c => { c`.*` });
      });
      if (!tpl) return req.error(404, 'Template nem található');

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.isBuffer(file) ? file : Buffer.from(file, 'base64'));
      const ws = wb.worksheets[0];
      if (!ws) return req.error(400, 'Üres munkafüzet');

      // fejlécek: 1. sor
      const fileHeaders = [];
      ws.getRow(1).eachCell({ includeEmpty: false }, (cell, i) => fileHeaders.push({ index: i, header: String(plain(cell.value)).trim() }));

      const colByHeader = new Map(tpl.columns.map(c => [norm(c.header), c]));
      const seen = new Set();
      const headers = fileHeaders.map(h => {
        const known = colByHeader.has(norm(h.header));
        if (known) seen.add(norm(h.header));
        return { ...h, status: known ? 'ok' : 'extra' };
      });
      for (const c of tpl.columns) if (!seen.has(norm(c.header)))
        headers.push({ index: 0, header: c.header, status: 'missing' });

      // adatsorok
      const errors = [], rows = [];
      ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
        if (rowNo === 1) return;
        const obj = {};
        for (const h of fileHeaders) {
          const value = plain(row.getCell(h.index).value);
          obj[h.header] = value;
          const col = colByHeader.get(norm(h.header));
          const msg = col ? checkCell(col, value) : (value != null && value !== '' ? 'Felesleges oszlop adata' : null);
          if (msg) errors.push({ row: rowNo, column: h.header, message: msg });
        }
        // hiányzó kötelező oszlopok
        for (const c of tpl.columns) if (!seen.has(norm(c.header)) && c.required)
          errors.push({ row: rowNo, column: c.header, message: 'Hiányzó kötelező oszlop' });
        rows.push({ rowNo, data: obj });
      });

      const hasHeaderError = headers.some(h => h.status === 'missing' || (tpl.strict && h.status === 'extra'));
      const uploadID = cds.utils.uuid();
      await INSERT.into(Uploads).entries({
        ID: uploadID, template_ID: templateID, fileName,
        rowCount: rows.length, errorCount: errors.length,
        rows: rows.map(r => ({ ID: cds.utils.uuid(), rowNo: r.rowNo, data: JSON.stringify(r.data) }))
      });

      return { uploadID, valid: !hasHeaderError && !errors.length, headers, errors, rows: JSON.stringify(rows) };
    });

    return super.init();
  }
};