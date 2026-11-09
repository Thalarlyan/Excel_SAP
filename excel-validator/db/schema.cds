namespace excel;
using { cuid, managed } from '@sap/cds/common';

entity Templates : cuid, managed {
  name        : String(100) @mandatory;
  description : String(255);
  strict      : Boolean default true;   // felesleges fejlécek hibának számítanak
  columns     : Composition of many TemplateColumns on columns.template = $self;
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
  rows       : Composition of many UploadRows on rows.upload = $self;
}

entity UploadRows {
  key ID : UUID;
  upload : Association to Uploads;
  rowNo  : Integer;
  data   : LargeString;   // JSON: { "Fejléc": érték, ... }
}