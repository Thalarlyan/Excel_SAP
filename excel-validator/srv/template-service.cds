using excel from '../db/schema';

service TemplateService @(path: '/odata/v4/templates') {
  entity Templates       as projection on excel.Templates;
  entity TemplateColumns as projection on excel.TemplateColumns;
  entity Uploads         as projection on excel.Uploads;
  entity UploadRows      as projection on excel.UploadRows;

  type HeaderResult { index: Integer; header: String; status: String; } // ok | missing | extra
  type CellError    { row: Integer; column: String; message: String; }
  type ValidationResult {
    uploadID : UUID;
    valid    : Boolean;
    headers  : many HeaderResult;
    errors   : many CellError;
    rows     : LargeString;   // JSON tömb a táblázat megjelenítéséhez
  }

  action validateExcel(templateID: UUID, fileName: String, file: LargeBinary) returns ValidationResult;
}