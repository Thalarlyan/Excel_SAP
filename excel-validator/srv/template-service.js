const cds = require('@sap/cds');
const ExcelJS = require('exceljs');

const TYPES = ['string', 'number', 'integer', 'date', 'boolean'];
const norm = v => String(v ?? '').trim().toLowerCase();
const isEmpty = v => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

// az exceljs cellaértékei lehetnek objektumok (képlet, rich text, hivatkozás, hiba)
function plain(v) {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return plain(v.result);
    if (v.richText) return v.richText.map(r => r.text).join('');
    if ('text' in v) return v.text;
    if ('error' in v) return v.error;
  }
  return v;
}

function checkCell(col, value) {
  if (isEmpty(value)) return col.required ? 'Kötelező mező' : null;
  switch (col.type) {
    case 'number':  if (typeof value === 'boolean' || isNaN(Number(value))) return 'Nem szám'; break;
    case 'integer': if (typeof value === 'boolean' || !Number.isInteger(Number(value))) return 'Nem egész szám'; break;
    case 'date':    if (!(value instanceof Date) && (typeof value !== 'string' || isNaN(Date.parse(value)))) return 'Nem dátum'; break;
    case 'boolean': if (typeof value !== 'boolean' && !['true', 'false', '0', '1', 'igen', 'nem'].includes(norm(value))) return 'Nem logikai érték'; break;
  }
  if (col.regex) {
    const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
    if (!new RegExp(col.regex).test(text)) return `Nem felel meg: ${col.regex}`;
  }
  return null;
}

module.exports = class TemplateService extends cds.ApplicationService {
  init() {
    const { Templates, Uploads } = this.entities;

    // template mentése előtti ellenőrzések (fejléc, típus, regex)
    this.before(['CREATE', 'UPDATE'], Templates, req => {
      if (req.event === 'CREATE' && !(req.data.columns || []).length)
        return req.error(400, 'Legalább egy oszlop szükséges');
      const seen = new Set();
      for (const c of req.data.columns || []) {
        const h = norm(c.header);
        if (!h) return req.error(400, 'Üres fejléc');
        if (seen.has(h)) return req.error(400, `Duplikált fejléc: ${c.header}`);
        seen.add(h);
        if (c.type && !TYPES.includes(c.type)) return req.error(400, `Ismeretlen típus: ${c.type}`);
        if (!c.regex) continue;
        if (c.regex.length > 300) return req.error(400, `Túl hosszú regex: ${c.header}`);
        try { new RegExp(c.regex); } catch { return req.error(400, `Érvénytelen regex: ${c.header}`); }
      }
    });

    // template törlésekor a hozzá tartozó feltöltések (és soraik) is törlődnek
    this.before('DELETE', Templates, async req => {
      const ID = req.data.ID;
      const uploads = await SELECT.from(Uploads).columns('ID').where({ template_ID: ID });
      for (const u of uploads) await DELETE.from(Uploads, u.ID);   // a Composition miatt a sorok is törlődnek
    });

    this.on('validateExcel', async req => {
      const { templateID, fileName, file } = req.data;
      if (!file) return req.error(400, 'Hiányzó fájl');
      const tpl = await SELECT.one.from(Templates, templateID).columns(t => {
        t`.*`, t.columns(c => { c`.*` });
      });
      if (!tpl) return req.error(404, 'Template nem található');
      tpl.columns.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

      const wb = new ExcelJS.Workbook();
      try {
        await wb.xlsx.load(Buffer.isBuffer(file) ? file : Buffer.from(file, 'base64'));
      } catch {
        return req.error(400, 'A fájl nem olvasható .xlsx munkafüzetként');
      }
      const ws = wb.worksheets[0];
      if (!ws || ws.rowCount === 0) return req.error(400, 'Üres munkafüzet');

      // fejlécek: 1. sor
      const fileHeaders = [];
      ws.getRow(1).eachCell({ includeEmpty: false }, (cell, i) => {
        const header = String(plain(cell.value) ?? '').trim();
        if (header) fileHeaders.push({ index: i, header });
      });

      const colByHeader = new Map(tpl.columns.map(c => [norm(c.header), c]));
      const seen = new Set();
      const headers = fileHeaders.map(h => {
        const key = norm(h.header);
        let status = 'extra';
        if (seen.has(key)) status = 'duplicate';
        else if (colByHeader.has(key)) status = 'ok';
        seen.add(key);
        return { ...h, status, required: !!colByHeader.get(key)?.required };
      });
      for (const c of tpl.columns) if (!seen.has(norm(c.header)))
        headers.push({ index: 0, header: c.header, status: 'missing', required: !!c.required });

      // adatsorok
      const errors = [], rows = [];
      ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
        if (rowNo === 1) return;
        const obj = {}, rowErrors = [];
        let hasValue = false;
        headers.forEach(h => {
          if (!h.index) return;                              // hiányzó oszlop: nincs cellája
          const raw = plain(row.getCell(h.index).value);
          const value = raw instanceof Date ? raw : (raw ?? null);
          if (!isEmpty(value)) hasValue = true;
          obj[h.index] = value;
          let msg = null;
          if (h.status === 'ok') msg = checkCell(colByHeader.get(norm(h.header)), value);
          else if (h.status === 'duplicate') msg = isEmpty(value) ? null : 'Duplikált oszlop';
          else if (tpl.strict && !isEmpty(value)) msg = 'Felesleges oszlop adata';
          if (msg) rowErrors.push({ row: rowNo, column: h.header, colIndex: h.index, message: msg });
        });
        if (!hasValue) return;                               // csak formázott, de üres sor
        errors.push(...rowErrors);
        rows.push({ rowNo, data: obj });
      });

      const hasHeaderError = headers.some(h =>
        (h.status === 'missing' && h.required) ||
        h.status === 'duplicate' ||
        (tpl.strict && h.status === 'extra'));
      const valid = !hasHeaderError && !errors.length;

      const uploadID = cds.utils.uuid();
      await INSERT.into(Uploads).entries({
        ID: uploadID, template_ID: templateID, fileName,
        rowCount: rows.length, errorCount: errors.length, valid,
        result: JSON.stringify({ strict: !!tpl.strict, headers, errors }),
        rows: rows.map(r => ({ ID: cds.utils.uuid(), rowNo: r.rowNo, data: JSON.stringify(r.data) }))
      });

      return { uploadID, valid, strict: !!tpl.strict, headers, errors, rows: JSON.stringify(rows) };
    });

    return super.init();
  }
};
