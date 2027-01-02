type DashboardPayload = Record<string, unknown>;

export type ShopFloorStatusPatch = {
  jcNo: string;
  partCode: string;
  optionNumber: string;
  setupNo: string;
  machine: string;
  stage: string;
  stageLabel?: string;
  doneBy?: string;
  worker?: string;
  remark?: string;
  completedAt?: string;
};

const stageLabels: Record<string, string> = {
  raw_material_at_machine: "Raw material at the machine",
  presetting: "Pre setting done",
  setting: "Setting done",
  quality_approval: "Quality approval",
  trial_pieces: "20 pcs produced",
  trial_approval: "Quality approval of 20 pcs",
  operator_started: "Operator assigned and machine started",
  item_complete: "Item complete",
};

const stageRanks = new Map([
  ["raw_material_at_machine", 0],
  ["presetting", 1],
  ["setting", 2],
  ["quality_approval", 3],
  ["trial_pieces", 4],
  ["trial_approval", 5],
  ["worker_start", 6],
  ["operator_started", 6],
  ["item_complete", 7],
]);

export function shopFloorStatusPatchFromAction(path: string, body: Record<string, unknown>): ShopFloorStatusPatch | undefined {
  if (path !== "data-entry") return undefined;
  return shopFloorStatusPatchFromDataEntry(body.entryType, body.payload);
}

function shopFloorStatusPatchFromDataEntry(entryType: unknown, payloadValue: unknown): ShopFloorStatusPatch | undefined {
  if (text(entryType) !== "shop_floor_status") return undefined;
  const payload = record(payloadValue);
  // Sent back by Quality for re-setting: the setup is back at the machinist's Setting done step.
  const sentBack = text(payload.stage) === "resetting";
  const patch = {
    jcNo: text(payload.jcNo),
    partCode: text(payload.partCode),
    optionNumber: displayText(payload.optionNumber),
    setupNo: displayText(payload.setupNo),
    machine: displayText(payload.machine),
    stage: sentBack ? "raw_material_at_machine" : text(payload.stage),
    stageLabel: optionalText(payload.stageLabel),
    doneBy: optionalText(payload.doneBy),
    worker: optionalText(payload.worker),
    remark: optionalText(payload.remark),
    completedAt: optionalText(payload.completedAt),
  };
  return shopFloorStatusKey(patch) && patch.stage ? patch : undefined;
}

export function upsertShopFloorStatusPatch(current: ShopFloorStatusPatch[], patch: ShopFloorStatusPatch) {
  const patchKey = shopFloorStatusKey(patch);
  return [
    ...current.filter((item) => shopFloorStatusKey(item) !== patchKey),
    patch,
  ];
}

export function retainUnconfirmedShopFloorStatusPatches(payload: DashboardPayload, patches: ShopFloorStatusPatch[]) {
  if (!patches.length) return patches;
  const productionControl = record(payload.productionControl);
  const rowsByKey = new Map(array(productionControl.machinePlanDetailRows).map((row) => {
    const rowRecord = record(row);
    return [shopFloorStatusKey({
      jcNo: text(rowRecord.jcNo),
      partCode: text(rowRecord.partCode),
      optionNumber: displayText(rowRecord.optionNumber),
      setupNo: displayText(rowRecord.setupNo),
      machine: displayText(rowRecord.machine),
    }), rowRecord];
  }));
  return patches.filter((patch) => {
    const row = rowsByKey.get(shopFloorStatusKey(patch));
    // Shop floor pages are not sent finished setups, so a missing one is confirmed.
    if (!row) return patch.stage !== "item_complete";
    return stageRank(row.shopFloorStage) < stageRank(patch.stage);
  });
}

export function applyShopFloorStatusPatches(payload: DashboardPayload, patches: ShopFloorStatusPatch[]) {
  if (!patches.length) return payload;
  const productionControl = record(payload.productionControl);
  const rows = array(productionControl.machinePlanDetailRows);
  if (!rows.length) return payload;
  const patchesByKey = new Map(patches.map((patch) => [shopFloorStatusKey(patch), patch]));
  let changed = false;
  const patchedRows = rows.map((row) => {
    const rowRecord = record(row);
    const patch = patchesByKey.get(shopFloorStatusKey({
      jcNo: text(rowRecord.jcNo),
      partCode: text(rowRecord.partCode),
      optionNumber: displayText(rowRecord.optionNumber),
      setupNo: displayText(rowRecord.setupNo),
      machine: displayText(rowRecord.machine),
    }));
    if (!patch) return row;
    changed = true;
    return {
      ...rowRecord,
      shopFloorStage: patch.stage,
      shopFloorStageLabel: patch.stageLabel || stageLabels[patch.stage] || patch.stage,
      shopFloorDoneBy: patch.doneBy || "",
      shopFloorWorker: patch.worker || "",
      shopFloorRemark: patch.remark || "",
      shopFloorUpdatedAt: patch.completedAt || "",
      runningStatus: optimisticRunningStatus(patch.stage, rowRecord.runningStatus),
    };
  });
  if (!changed) return payload;
  const patchedJobCards = patchJobCardRows(array(productionControl.jobCardStatusTiles), patches);
  return {
    ...payload,
    productionControl: {
      ...productionControl,
      machinePlanDetailRows: patchedRows,
      ...(patchedJobCards.changed ? { jobCardStatusTiles: patchedJobCards.rows } : {}),
    },
  };
}

function patchJobCardRows(rows: unknown[], patches: ShopFloorStatusPatch[]) {
  let changed = false;
  const patchedRows = rows.map((row) => {
    const rowRecord = record(row);
    const matchingPatches = patches.filter((patch) =>
      text(rowRecord.jcNo || rowRecord.JobCardNo || rowRecord.jobCard).toLowerCase() === patch.jcNo.toLowerCase() &&
      text(rowRecord.partCode || rowRecord["PART CODE"] || rowRecord.itemCode).toLowerCase() === patch.partCode.toLowerCase() &&
      (!text(rowRecord.optionNumber || rowRecord.selectedOption || rowRecord.option) ||
        text(rowRecord.optionNumber || rowRecord.selectedOption || rowRecord.option).toLowerCase() === patch.optionNumber.toLowerCase()),
    );
    if (!matchingPatches.length) return row;
    const latestPatch = matchingPatches[matchingPatches.length - 1]!;
    changed = true;
    return {
      ...rowRecord,
      runningStatus: optimisticRunningStatus(latestPatch.stage, rowRecord.runningStatus),
      shopFloorStage: latestPatch.stage,
      shopFloorStageLabel: latestPatch.stageLabel || stageLabels[latestPatch.stage] || latestPatch.stage,
      shopFloorUpdatedAt: latestPatch.completedAt || "",
    };
  });
  return { changed, rows: patchedRows };
}

function optimisticRunningStatus(stage: string, current: unknown) {
  if (stage === "item_complete") return "Complete";
  if (stage === "operator_started") return "Running";
  if (["setting", "quality_approval", "trial_pieces", "trial_approval"].includes(stage)) return "Setup complete";
  return current;
}

function stageRank(stage: unknown) {
  return stageRanks.get(text(stage)) ?? -1;
}

function shopFloorStatusKey(value: Pick<ShopFloorStatusPatch, "jcNo" | "partCode" | "optionNumber" | "setupNo" | "machine">) {
  const parts = [value.jcNo, value.partCode, value.optionNumber, value.setupNo, value.machine].map((part) => text(part).toLowerCase());
  return parts.every(Boolean) ? parts.join("|") : "";
}

function record(value: unknown): DashboardPayload {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as DashboardPayload : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown) {
  return String(value ?? "").trim();
}

function optionalText(value: unknown) {
  const cleaned = text(value);
  return cleaned || undefined;
}

function displayText(value: unknown) {
  const cleaned = text(value);
  return cleaned && cleaned !== "-" ? cleaned : "";
}
