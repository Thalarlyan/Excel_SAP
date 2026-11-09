sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/core/Fragment",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageToast",
  "sap/m/MessageBox"
], function (Controller, Fragment, JSONModel, MessageToast, MessageBox) {
  "use strict";

  const emptyColumn = () => ({
    header: "", type: "string", required: false, regex: "",
    headerState: "None", headerStateText: "", regexState: "None"
  });

  return Controller.extend("excel.validator.controller.Templates", {

    onOpen(oEvent) {
      const id = oEvent.getSource().getBindingContext().getProperty("ID");
      this.getOwnerComponent().getRouter().navTo("upload", { templateID: id });
    },

    async onDelete(oEvent) {
      const ctx = oEvent.getParameter("listItem").getBindingContext();
      try {
        await ctx.delete();
        MessageToast.show("Template deleted");
      } catch (e) {
        MessageBox.error(e.message);
      }
    },

    // ---------- New template dialog ----------

    async onNew() {
      this._pDialog ??= Fragment.load({
        id: this.getView().getId(),
        name: "excel.validator.view.TemplateDialog",
        controller: this
      }).then(oDialog => {
        this.getView().addDependent(oDialog);
        return oDialog;
      });

      const oDialog = await this._pDialog;
      oDialog.setModel(new JSONModel({
        title: "New template",
        name: "", nameState: "None",
        description: "",
        strict: true,
        columns: [emptyColumn()]
      }), "dlg");
      oDialog.open();
    },

    async _dlg() { return this._pDialog; },

    async onAddColumn() {
      const oModel = (await this._dlg()).getModel("dlg");
      oModel.getProperty("/columns").push(emptyColumn());
      oModel.refresh(true);
    },

    async onRemoveColumn(oEvent) {
      const oModel = (await this._dlg()).getModel("dlg");
      const idx = Number(oEvent.getSource().getBindingContext("dlg").getPath().split("/").pop());
      oModel.getProperty("/columns").splice(idx, 1);
      oModel.refresh(true);
    },

    async onCancelTemplate() {
      (await this._dlg()).close();
    },

    // returns true if everything is valid; sets value states on the fields
    _validate(oModel) {
      let ok = true;
      const data = oModel.getData();

      data.nameState = data.name.trim() ? "None" : "Error";
      if (data.nameState === "Error") ok = false;

      const seen = new Set();
      data.columns.forEach(c => {
        c.headerState = "None"; c.regexState = "None";
        const h = c.header.trim().toLowerCase();
        if (!h) {
          c.headerState = "Error"; c.headerStateText = "Header is required"; ok = false;
        } else if (seen.has(h)) {
          c.headerState = "Error"; c.headerStateText = "Duplicate header"; ok = false;
        }
        seen.add(h);
        if (c.regex) {
          try { new RegExp(c.regex); } catch { c.regexState = "Error"; ok = false; }
        }
      });

      oModel.refresh(true);
      return ok;
    },

    async onSaveTemplate() {
      const oDialog = await this._dlg();
      const oModel = oDialog.getModel("dlg");

      if (!oModel.getProperty("/columns").length) {
        MessageBox.error("Add at least one column.");
        return;
      }
      if (!this._validate(oModel)) {
        MessageToast.show("Please fix the highlighted fields.");
        return;
      }

      const d = oModel.getData();
      const payload = {
        name: d.name.trim(),
        description: d.description.trim() || null,
        strict: d.strict,
        columns: d.columns.map((c, i) => ({
          position: i + 1,
          header: c.header.trim(),
          type: c.type,
          required: c.required,
          regex: c.regex || null
        }))
      };

      oDialog.setBusy(true);
      const oBinding = this.byId("templatesTable").getBinding("items");
      const ctx = oBinding.create(payload);        // deep create: template + columns
      try {
        await ctx.created();
        oDialog.close();
        MessageToast.show("Template created");
      } catch (e) {
        ctx.delete().catch(() => {});              // drop the failed transient row
        MessageBox.error(e.message || "Saving failed.");
      } finally {
        oDialog.setBusy(false);
      }
    }
  });
});