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

    onDelete(oEvent) {
      const ctx = oEvent.getParameter("listItem").getBindingContext();
      MessageBox.confirm(`Delete template "${ctx.getProperty("name")}" and all of its uploads?`, {
        emphasizedAction: MessageBox.Action.OK,
        onClose: async action => {
          if (action !== MessageBox.Action.OK) return;
          try {
            await ctx.delete();
            MessageToast.show("Template deleted");
          } catch (e) {
            MessageBox.error(e.message);
          }
        }
      });
    },

    // ---------- New / edit template dialog ----------

    _getDialog() {
      this._pDialog ??= Fragment.load({
        id: this.getView().getId(),
        name: "excel.validator.view.TemplateDialog",
        controller: this
      }).then(oDialog => {
        this.getView().addDependent(oDialog);
        return oDialog;
      });
      return this._pDialog;
    },

    async _dlg() { return this._getDialog(); },

    async onNew() {
      const oDialog = await this._getDialog();
      oDialog.setModel(new JSONModel({
        title: "New template", editID: null,
        name: "", nameState: "None",
        description: "",
        strict: true,
        columns: [emptyColumn()]
      }), "dlg");
      oDialog.open();
    },

    async onEdit(oEvent) {
      const ID = oEvent.getSource().getBindingContext().getProperty("ID");
      const oDialog = await this._getDialog();
      oDialog.setBusy(true);
      oDialog.setModel(new JSONModel({ title: "Edit template", columns: [] }), "dlg");
      oDialog.open();
      try {
        // load the template with its columns, ordered by position
        const tpl = await this.getView().getModel()
          .bindContext(`/Templates(${ID})`, null, { $expand: "columns($orderby=position)" })
          .requestObject();
        oDialog.getModel("dlg").setData({
          title: `Edit template: ${tpl.name}`, editID: ID,
          name: tpl.name, nameState: "None",
          description: tpl.description || "",
          strict: !!tpl.strict,
          columns: tpl.columns.map(c => ({
            ...emptyColumn(),
            header: c.header, type: c.type || "string",
            required: !!c.required, regex: c.regex || ""
          }))
        });
      } catch (e) {
        oDialog.close();
        MessageBox.error(e.message || "Could not load the template.");
      } finally {
        oDialog.setBusy(false);
      }
    },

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

    async onMoveColumn(oEvent) {
      const oModel = (await this._dlg()).getModel("dlg");
      const cols = oModel.getProperty("/columns");
      const idx = Number(oEvent.getSource().getBindingContext("dlg").getPath().split("/").pop());
      const to = idx + (oEvent.getSource().data("dir") === "up" ? -1 : 1);
      if (to < 0 || to >= cols.length) return;
      [cols[idx], cols[to]] = [cols[to], cols[idx]];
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
      try {
        if (d.editID) await this._update(d.editID, payload);
        else await this._create(payload);
        oDialog.close();
        MessageToast.show(d.editID ? "Template updated" : "Template created");
      } catch (e) {
        MessageBox.error(e.message || "Saving failed.");
      } finally {
        oDialog.setBusy(false);
      }
    },

    async _create(payload) {
      const oBinding = this.byId("templatesTable").getBinding("items");
      const ctx = oBinding.create(payload);        // deep create: template + columns
      try {
        await ctx.created();
      } catch (e) {
        ctx.delete().catch(() => {});              // drop the failed transient row
        throw e;
      }
    },

    // The OData V4 model can't do deep updates, so the template and its columns
    // are sent in one PATCH; CAP replaces the columns composition.
    async _update(ID, payload) {
      const base = this.getOwnerComponent().getManifestEntry("/sap.app/dataSources/mainService/uri");
      const res = await fetch(`${base}Templates(${ID})`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error?.message || `Update failed (HTTP ${res.status})`);
      }
      this.byId("templatesTable").getBinding("items").refresh();
    }
  });
});
