sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/json/JSONModel",
  "sap/ui/core/CustomData",
  "sap/ui/table/Column",
  "sap/m/Label",
  "sap/m/Text",
  "sap/m/MessageBox"
], function (Controller, JSONModel, CustomData, Column, Label, Text, MessageBox) {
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
        rows: [], busy: false,
        summaryVisible: false, summaryText: "", summaryType: "Success",
        missingVisible: false, missingText: ""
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
        this._render(ctx.getBoundContext().getObject());
      } catch (err) {
        MessageBox.error(err.message || "Validation failed.");
      } finally {
        oView.setProperty("/busy", false);
      }
    },

    _render(res) {
      const oView = this.getView().getModel("view");
      const oTable = this.byId("resultTable");

      // error lookup: "row|header" -> message
      const errMap = new Map(res.errors.map(e => [e.row + "|" + e.column, e.message]));

      // columns come from the file's own headers (those with index > 0)
      const fileHeaders = res.headers.filter(h => h.index > 0);
      const missing = res.headers.filter(h => h.status === "missing").map(h => h.header);

      oTable.destroyColumns();
      oTable.addColumn(new Column({
        width: "5rem",
        label: new Label({ text: "Row" }),
        template: new Text({ text: "{view>rowNo}" })
      }));
      fileHeaders.forEach((h, i) => {
        const col = new Column({
          label: new Label({ text: h.header }),
          template: new Text({
            text: `{view>c${i}/v}`,
            tooltip: `{view>c${i}/msg}`,
            wrapping: false,
            customData: [new CustomData({ key: "error", value: `{view>c${i}/err}`, writeToDom: true })]
          })
        });
        if (h.status !== "ok") col.addStyleClass("hdrError");   // extra header
        oTable.addColumn(col);
      });

      // rows -> { rowNo, c0: {v, err, msg}, c1: {...} }
      const rows = JSON.parse(res.rows).map(r => {
        const o = { rowNo: r.rowNo };
        fileHeaders.forEach((h, i) => {
          const msg = errMap.get(r.rowNo + "|" + h.header);
          o["c" + i] = { v: fmt(r.data[h.header]), err: !!msg, msg: msg || "" };
        });
        return o;
      });

      const errCount = res.errors.length;
      oView.setData({
        rows, busy: false,
        summaryVisible: true,
        summaryType: res.valid ? "Success" : "Error",
        summaryText: res.valid
          ? `File is valid (${rows.length} rows).`
          : `${rows.length} rows checked, ${errCount} cell error(s).`,
        missingVisible: missing.length > 0,
        missingText: "Missing headers: " + missing.join(", ")
      });
    }
  });
});