namespace excel;
using { cuid, managed } from '@sap/cds/common';

entity Templates : cuid, managed {
  name        : String(100) @mandatory;
  description : String(255);
  strict      : Boolean default true;   // felesleges fejlécek hibának számítanak
  columns     : Composition of many TemplateColumns on columns.template = $self;
  uploads     : Association to many Uploads on uploads.template = $self;   // törléskor a service törli
}

entity TemplateColumns : cuid {
  template : Association to Templates;
  position : Integer;
  header   : String(100) @mandatory;
  type     : String(10) default 'string';  // string | number | integer | date | boolean
  required : Boolean default false;
  regex    : String(500);
}

entity Uploads : cuid, managed {
  template   : Association to Templates;
  fileName   : String(255);
  rowCount   : Integer;
  errorCount : Integer;
  valid      : Boolean;
  result     : LargeString;   // JSON: { headers: [...], errors: [...] } az újbóli megjelenítéshez
  rows       : Composition of many UploadRows on rows.upload = $self;
}

entity UploadRows {
  key ID : UUID;
  upload : Association to Uploads;
  rowNo  : Integer;
  data   : LargeString;   // JSON: { "<oszlopindex>": érték, ... } (a fejlécek a result-ban)
}