sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/json/JSONModel",
  "sap/ui/core/CustomData",
  "sap/ui/table/Column",
  "sap/m/Label",
  "sap/m/Text",
  "sap/m/MessageBox",
  "sap/m/MessageToast"
], function (Controller, JSONModel, CustomData, Column, Label, Text, MessageBox, MessageToast) {
  "use strict";

  const fmt = v => {
    if (v === null || v === undefined) return "";
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return v.slice(0, 10); // dates
    return String(v);
  };

  return Controller.extend("excel.validator.controller.Upload", {

    onInit() {
      this.getView().setModel(new JSONModel(), "view");
      this._reset();
      this.getOwnerComponent().getRouter().getRoute("upload")
        .attachPatternMatched(this._onMatched, this);
    },

    _onMatched(oEvent) {
      this._templateID = oEvent.getParameter("arguments").templateID;
      this.getView().bindElement({ path: `/Templates(${this._templateID})` });
      this._reset();
    },

    _reset() {
      this.byId("resultTable")?.destroyColumns();
      this.getView().getModel("view").setData({
        rows: [], busy: false, visibleRows: 5, tableTitle: "",
        summaryVisible: false, summaryText: "", summaryType: "Success",
        missingText: "", headerErrorText: "", warningText: ""
      });
    },

    onNavBack() {
      this.getOwnerComponent().getRouter().navTo("templates");
    },

    onTypeMismatch() {
      MessageBox.error("Only .xlsx files are supported.");
    },

    onFileChange(oEvent) {
      const file = oEvent.getParameter("files")?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => this._validate(file.name, reader.result.split(",")[1]);
      reader.onerror = () => MessageBox.error("Could not read the file.");
      reader.readAsDataURL(file);
      this.byId("fileUploader").clear();   // lets the user pick the same file again
    },

    async _validate(fileName, base64) {
      const oView = this.getView().getModel("view");
      oView.setProperty("/busy", true);
      try {
        const ctx = this.getView().getModel().bindContext("/validateExcel(...)");
        ctx.setParameter("templateID", this._templateID);
        ctx.setParameter("fileName", fileName);
        ctx.setParameter("file", base64);
        await ctx.execute();
        const res = ctx.getBoundContext().getObject();
        this._render(fileName, { ...res, rows: JSON.parse(res.rows) });
        this.byId("uploadsTable").getBinding("items")?.refresh();
      } catch (err) {
        MessageBox.error(err.message || "Validation failed.");
      } finally {
        oView.setProperty("/busy", false);
      }
    },

    // ---------- stored uploads ----------

    async onOpenUpload(oEvent) {
      const ID = oEvent.getSource().getBindingContext().getProperty("ID");
      const oView = this.getView().getModel("view");
      oView.setProperty("/busy", true);
      try {
        const up = await this.getView().getModel()
          .bindContext(`/Uploads(${ID})`, null, { $expand: "rows($orderby=rowNo)" })
          .requestObject();
        const result = JSON.parse(up.result || "{}");
        this._render(up.fileName, {
          valid: up.valid,
          strict: result.strict,
          headers: result.headers || [],
          errors: result.errors || [],
          rows: up.rows.map(r => ({ rowNo: r.rowNo, data: JSON.parse(r.data) }))
        });
      } catch (err) {
        MessageBox.error(err.message || "Could not load the upload.");
      } finally {
        oView.setProperty("/busy", false);
      }
    },

    onDeleteUpload(oEvent) {
      const ctx = oEvent.getParameter("listItem").getBindingContext();
      MessageBox.confirm(`Delete upload "${ctx.getProperty("fileName")}" and its stored data?`, {
        onClose: async action => {
          if (action !== MessageBox.Action.OK) return;
          try {
            await ctx.delete();
            MessageToast.show("Upload deleted");
          } catch (e) {
            MessageBox.error(e.message);
          }
        }
      });
    },

    // ---------- result table ----------

    // res: { valid, headers: [{index, header, status, required}], errors: [{row, colIndex, column, message}],
    //        rows: [{ rowNo, data: { <colIndex>: value } }] }
    _render(fileName, res) {
      const oView = this.getView().getModel("view");
      const oTable = this.byId("resultTable");

      // error lookup: "row|colIndex" -> message
      const errMap = new Map(res.errors.map(e => [e.row + "|" + e.colIndex, e.message]));

      // columns come from the file's own headers (those with index > 0)
      const fileHeaders = res.headers.filter(h => h.index > 0);
      const missingReq = res.headers.filter(h => h.status === "missing" && h.required).map(h => h.header);
      const missingOpt = res.headers.filter(h => h.status === "missing" && !h.required).map(h => h.header);
      const extra = fileHeaders.filter(h => h.status === "extra").map(h => h.header);
      const dup = fileHeaders.filter(h => h.status === "duplicate").map(h => h.header);
      const strict = res.strict !== false;

      oTable.destroyColumns();
      oTable.addColumn(new Column({
        width: "5rem",
        label: new Label({ text: "Row" }),
        template: new Text({ text: "{view>rowNo}" })
      }));
      fileHeaders.forEach((h, i) => {
        // sap.ui.table.Column is an Element (no addStyleClass), so the label carries the CSS class
        const label = new Label({
          text: h.status === "ok" ? h.header : `${h.header} (${h.status})`,
          tooltip: h.status === "ok" ? h.header
            : h.status === "duplicate" ? "This header appears more than once"
            : "This header is not part of the template"
        });
        if (h.status === "duplicate" || (h.status === "extra" && strict)) label.addStyleClass("hdrError");
        else if (h.status === "extra") label.addStyleClass("hdrWarn");
        oTable.addColumn(new Column({
          width: "11rem",
          label,
          template: new Text({
            text: `{view>c${i}/v}`,
            tooltip: `{view>c${i}/msg}`,
            wrapping: false,
            customData: [new CustomData({ key: "error", value: `{= \${view>c${i}/err} ? 'true' : 'false' }`, writeToDom: true })]
          })
        }));
      });

      // rows -> { rowNo, c0: {v, err, msg}, c1: {...} }
      const rows = res.rows.map(r => {
        const o = { rowNo: r.rowNo };
        fileHeaders.forEach((h, i) => {
          const msg = errMap.get(r.rowNo + "|" + h.index);
          o["c" + i] = { v: fmt(r.data[h.index]), err: !!msg, msg: msg || "" };
        });
        return o;
      });

      const errCount = res.errors.length;
      const errRows = new Set(res.errors.map(e => e.row)).size;
      const headerErrors = [];
      if (dup.length) headerErrors.push("Duplicate headers: " + dup.join(", "));
      if (extra.length && strict) headerErrors.push("Headers not in the template: " + extra.join(", "));
      const warnings = [];
      if (missingOpt.length) warnings.push("Missing optional headers: " + missingOpt.join(", "));
      if (extra.length && !strict) warnings.push("Ignored headers (not in the template): " + extra.join(", "));

      oView.setData({
        rows, busy: false,
        visibleRows: Math.min(Math.max(rows.length, 5), 20),
        tableTitle: `${fileName} – ${rows.length} rows`,
        summaryVisible: true,
        summaryType: res.valid ? "Success" : "Error",
        summaryText: res.valid
          ? `${fileName} is valid (${rows.length} rows).`
          : `${fileName}: ${rows.length} rows checked, ${errCount} cell error(s) in ${errRows} row(s).`,
        missingText: missingReq.length ? "Missing required headers: " + missingReq.join(", ") : "",
        headerErrorText: headerErrors.join(" · "),
        warningText: warnings.join(" · ")
      });
    }
  });
});
