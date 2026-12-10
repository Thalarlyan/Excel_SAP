# Excel Validator (CAP + SAPUI5)

Upload Excel files against user-defined templates and see invalid headers and cells highlighted in red.

## Run

```
npm install
npm start            # or: cds watch  (needs @sap/cds-dk installed globally)
```

Open http://localhost:4004/webapp/index.html

The database is SQLite in memory, so all data is gone after a restart.

## Features

- **Templates**: list, create, edit and delete them (edit with the pencil button, delete with the row's delete icon).
  Each column has a header, a type (text / number / integer / date / boolean), a required flag and an optional regex.
  *Strict* templates treat headers that are not in the template as errors; non-strict ones only show a warning.
- **Upload**: pick an `.xlsx` file. The first sheet is read and its first row is taken as the header row.
  - Headers that are not in the template (strict), or that appear twice, are shown in red. Missing required headers are listed in a red bar.
  - Invalid cells are red; hover a cell to see why.
  - Every upload is stored (rows plus validation result) and listed under *Previous uploads*. Click one to view it again, or delete it.
  - Deleting a template also deletes its uploads.

## API (`/odata/v4/templates`)

| Entity / action | Purpose |
|---|---|
| `Templates` (+ `columns` composition, `uploads` association) | Template CRUD; deep create/update of columns |
| `Uploads` (+ `rows` composition) | Stored uploads; `result` holds the headers/errors JSON |
| `validateExcel(templateID, fileName, file)` | `file` is the base64 `.xlsx`; validates, stores and returns the result |
