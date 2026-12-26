"use client"

import { useActionState, useState, type ReactNode } from "react"
import type { createDepartmentStoreRepository } from "@workspace/db"
import { isWholeNumberUnit } from "@workspace/db/store-quantity"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"

import {
  assignDepartmentAssetStorageAction,
  consumeDepartmentQuantityAction,
  createQualityGaugeSetAction,
  disbandQualityGaugeSetAction,
  moveQualityGaugeSetAction,
  recordDepartmentAssetLossAction,
  replaceQualityGaugeSetMemberAction,
  transferDepartmentAssetAction,
  transferDepartmentQuantityAction,
  type DepartmentStoreActionState,
} from "@/app/department-store/actions"
import { FormGrid, FormSection } from "@/components/ui/golden-patterns"
import { StoreQuantityInput } from "./store-quantity-input"
import { StoreStorageLocationField } from "./store-storage-location-field"

type Workspace = Awaited<ReturnType<ReturnType<typeof createDepartmentStoreRepository>["listStoreWorkspace"]>>
type StoreAction = (
  state: DepartmentStoreActionState,
  formData: FormData
) => Promise<DepartmentStoreActionState>

function ActionForm({ action, children, disabled = false, storeCode, submitLabel }: {
  action: StoreAction
  children: ReactNode
  disabled?: boolean
  storeCode: string
  submitLabel: string
}) {
  const [state, dispatch, pending] = useActionState(action, { error: null })
  return (
    <form action={dispatch} className="grid gap-4">
      <input type="hidden" name="store_code" value={storeCode} />
      {children}
      {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p> : null}
      <Button className="w-fit" disabled={pending || disabled} type="submit">
        {pending ? "Saving…" : submitLabel}
      </Button>
    </form>
  )
}

function TextField({ label, name, ...props }: React.ComponentProps<typeof Input> & {
  label: string
  name: string
}) {
  return <Field>
    <FieldLabel htmlFor={name}>{label}</FieldLabel><Input id={name} name={name} {...props} />
  </Field>
}

function QuantityField({ label, name, ...props }: React.ComponentProps<typeof StoreQuantityInput> & {
  label: string
  name: string
}) {
  return <Field>
    <FieldLabel htmlFor={name}>{label}</FieldLabel><StoreQuantityInput id={name} name={name} {...props} />
  </Field>
}

function SelectField({ children, label, name, ...props }: React.ComponentProps<typeof NativeSelect> & {
  label: string
  name: string
}) {
  return <Field>
    <FieldLabel htmlFor={name}>{label}</FieldLabel><NativeSelect id={name} className="w-full" name={name} {...props}>{children}</NativeSelect>
  </Field>
}

function DestinationFields({
  departments,
  machines,
  storageLocations,
  store,
  vendors,
}: {
  departments: Array<{ code: string; id: string; name: string }>
  machines: Array<{ id: string; machineNumber: string; name: string | null }>
  storageLocations: Workspace["storageLocations"]
  store: Workspace["store"]
  vendors: Array<{ code: string; id: string; name: string }>
}) {
  const [holderType, setHolderType] = useState<"STORE" | "DEPARTMENT" | "MACHINE" | "VENDOR">("STORE")
  const [holderReference, setHolderReference] = useState(store.defaultLocationId)
  const locations = storageLocations.locations.filter((location) =>
    location.storeCode.toLowerCase() === store.code.toLowerCase()
  )
  return <>
    <SelectField label="Physical destination" name="holder_type" required value={holderType}
      onValueChange={(value) => {
        setHolderType(value as typeof holderType)
        setHolderReference(value === "STORE" ? store.defaultLocationId : "")
      }}>
      <NativeSelectOption value="STORE">Location in this Store</NativeSelectOption>
      <NativeSelectOption value="DEPARTMENT">Department use</NativeSelectOption>
      <NativeSelectOption value="MACHINE">Machine use</NativeSelectOption>
      <NativeSelectOption value="VENDOR">Vendor</NativeSelectOption>
    </SelectField>
    <SelectField label={holderType === "STORE" ? "Store location" : "Destination"}
      name="holder_reference" required value={holderReference}
      onValueChange={setHolderReference}>
      {holderType === "STORE" ? locations.map((location) =>
        <NativeSelectOption key={location.id} value={location.id}>
          {location.code} · {location.name}
        </NativeSelectOption>) : null}
      {holderType !== "STORE" ? <NativeSelectOption value="">Select destination</NativeSelectOption> : null}
      {holderType === "DEPARTMENT" ? departments.map((department) =>
        <NativeSelectOption key={department.code} value={department.code}>{department.code} · {department.name}</NativeSelectOption>) : null}
      {holderType === "MACHINE" ? machines.map((machine) =>
        <NativeSelectOption key={machine.id} value={machine.id}>{machine.machineNumber} · {machine.name || machine.machineNumber}</NativeSelectOption>) : null}
      {holderType === "VENDOR" ? vendors.map((vendor) =>
        <NativeSelectOption key={vendor.id} value={vendor.id}>{vendor.code} · {vendor.name}</NativeSelectOption>) : null}
    </SelectField>
    <input name="vendor_id" type="hidden" value={holderType === "VENDOR" ? holderReference : ""} />
  </>
}

export type DepartmentStoreAction = "quantity" | "accountability" | "physical" | "consume" | "consume-single" | "adjust" | "gauge-create" | "gauge-move" | "gauge-replace" | "gauge-disband"

export function DepartmentStoreForms({ action, assets, consumables, departments, gaugeSets, machines, operatorName, selectedItemIds = [], storageAssets, storageLocations, store, stores, today, vendors }: {
  action: DepartmentStoreAction
  assets: Workspace["assets"]
  consumables: Workspace["consumables"]
  departments: Array<{ code: string; id: string; name: string }>
  gaugeSets: Workspace["gaugeSets"]
  machines: Array<{ id: string; machineNumber: string; name: string | null }>
  operatorName: string
  selectedItemIds?: string[]
  store: Workspace["store"]
  storageAssets: Array<{ assetCode: string; assetName: string }>
  storageLocations: Workspace["storageLocations"]
  stores: Workspace["stores"]
  today: string
  vendors: Array<{ code: string; id: string; name: string }>
}) {
  const availableConsumables = consumables.filter((item) => Number(item.availableQuantity) > 0)
  const movableAssets = assets.filter((asset) => asset.status !== "SCRAPPED" && asset.status !== "LOST")
  const availableGauges = assets.filter((asset) =>
    asset.isGauge && !asset.inGaugeSet && asset.status === "AVAILABLE" && asset.holderType === "STORE"
  )
  const otherStores = stores.filter((destination) => destination.id !== store.id &&
    (store.kind === "MAIN" || destination.kind === "MAIN"))
  const selectedConsumables = consumables.filter((item) =>
    selectedItemIds.includes(item.itemTypeId) && Number(item.availableQuantity) > 0
  )
  const [replacementSetId, setReplacementSetId] = useState("")
  const [transferItemId, setTransferItemId] = useState("")
  const [transferAssetCode, setTransferAssetCode] = useState("")
  const [useItemId, setUseItemId] = useState("")
  const transferItem = availableConsumables.find((item) => item.itemTypeId === transferItemId)
  const useItem = availableConsumables.find((item) => item.itemTypeId === useItemId)
  const [destinationStoreCode, setDestinationStoreCode] = useState("")
  const ownStorageLocations = storageLocations.locations.filter((location) =>
    location.storeCode.toLowerCase() === store.code.toLowerCase() && !location.isDefault
  )
  const replacementSet = gaugeSets.find((set) => set.id === replacementSetId)
  return <div className="grid gap-5">
    {action === "physical" ? <FormSection title="Set storage location"
      description={`Choose where a Unit ID is kept within ${store.name}. Its assigned destination and responsibility stay unchanged.`}
      width="standard">
      <ActionForm action={assignDepartmentAssetStorageAction} storeCode={store.code}
        submitLabel="Save storage location" disabled={!storageAssets.length}>
        <FormGrid className="xl:grid-cols-2">
          <SelectField label="Unit ID" name="asset_code" required>
            <NativeSelectOption value="">Select Unit ID</NativeSelectOption>
            {storageAssets.map((asset) => <NativeSelectOption key={asset.assetCode} value={asset.assetCode}>
              {asset.assetCode} · {asset.assetName}
            </NativeSelectOption>)}
          </SelectField>
          <SelectField label="Storage location" name="storage_location_id" required defaultValue="">
            <NativeSelectOption value="">Select storage location</NativeSelectOption>
            {ownStorageLocations.map((location) => <NativeSelectOption key={location.id} value={location.id}>
              {location.code}
            </NativeSelectOption>)}
          </SelectField>
          <TextField label="Note" name="remark" />
        </FormGrid>
        {!storageAssets.length ? <p className="text-sm text-muted-foreground">No Unit IDs are currently assigned to this Store.</p> : null}
        {!ownStorageLocations.length ? <p className="text-sm text-muted-foreground">Add a location code for this Store in Location Master.</p> : null}
      </ActionForm>
    </FormSection> : null}

    {action === "quantity" ? <FormSection
      title="Transfer consumable stock"
      description="Transfer Consumable quantity to another Store."
      width="wide">
      <ActionForm action={transferDepartmentQuantityAction} storeCode={store.code} submitLabel="Transfer Quantity">
        <FormGrid className="xl:grid-cols-2">
          <SelectField label="Consumable Asset Code" name="item_type_id" required
            value={transferItemId} onValueChange={setTransferItemId}>
            <NativeSelectOption value="">Select an available item</NativeSelectOption>
            {availableConsumables.map((item) => <NativeSelectOption key={item.itemTypeId} value={item.itemTypeId}>
              {item.typeCode} · {item.assetName} · available {item.availableQuantity} {item.unit}
            </NativeSelectOption>)}
          </SelectField>
          <SelectField label={store.kind === "MAIN" ? "Receiving Store" : "Receiving Main Store"} name="destination_store_code" required
            value={destinationStoreCode} onValueChange={setDestinationStoreCode}>
            <NativeSelectOption value="">Select Store</NativeSelectOption>
            {otherStores.map((destination) => <NativeSelectOption key={destination.id} value={destination.code}>
              {destination.name}
            </NativeSelectOption>)}
          </SelectField>
          <QuantityField label="Quantity" name="quantity" required
            whole={isWholeNumberUnit(transferItem?.unit ?? "")} />
          {store.kind === "MAIN" ? <StoreStorageLocationField id="quantity-transfer-location" itemTypeId={transferItemId}
            storage={storageLocations} storeCode={destinationStoreCode} /> : null}
          <TextField label="Remark" name="remark" />
        </FormGrid>
      </ActionForm>
    </FormSection> : null}

    {action === "accountability" ? <FormSection title="Transfer Unit ID accountability"
      description="If the Unit ID is in this Store, it also moves physically to the receiving Store. A machine or department keeps holding it when only responsibility changes."
      width="wide">
      <ActionForm action={transferDepartmentAssetAction} storeCode={store.code} submitLabel="Transfer Accountability">
        <FormGrid className="xl:grid-cols-2">
          <SelectField label="Unit ID" name="asset_code" required
            value={transferAssetCode} onValueChange={setTransferAssetCode}>
            <NativeSelectOption value="">Select Unit ID</NativeSelectOption>
            {movableAssets.map((asset) => <NativeSelectOption key={asset.assetCode} value={asset.assetCode}>
              {asset.assetCode} · {asset.assetName}
            </NativeSelectOption>)}
          </SelectField>
          <SelectField label={store.kind === "MAIN" ? "Receiving Store" : "Receiving Main Store"} name="destination_store_code" required
            value={destinationStoreCode} onValueChange={setDestinationStoreCode}>
            <NativeSelectOption value="">Select Store</NativeSelectOption>
            {otherStores.map((destination) => <NativeSelectOption key={destination.id} value={destination.code}>
              {destination.name}
            </NativeSelectOption>)}
          </SelectField>
          <TextField label="Reason / handover note" name="remark" />
          {store.kind === "MAIN" ? <StoreStorageLocationField id="asset-transfer-location"
            itemTypeId={assets.find((asset) => asset.assetCode === transferAssetCode)?.itemTypeId ?? ""}
            storage={storageLocations} storeCode={destinationStoreCode} /> : null}
        </FormGrid>
      </ActionForm>
    </FormSection> : null}

    {(action === "consume" || action === "consume-single") && store.kind !== "MAIN" ? <FormSection
      title={action === "consume-single" ? "Record use" : "Record multiple uses"}
      description="Record only the quantity actually used. Unused stock stays available here."
      width={action === "consume-single" ? "standard" : "wide"}>
      <ActionForm action={consumeDepartmentQuantityAction}
        disabled={action === "consume-single" ? !useItemId : !selectedConsumables.length}
        storeCode={store.code} submitLabel="Record Use">
        <FormGrid className="xl:grid-cols-2">
          {action === "consume-single" ? <>
            <SelectField label="Asset Code" name="item_type_id" required
              value={useItemId} onValueChange={setUseItemId}>
              <NativeSelectOption value="">Select Asset Code</NativeSelectOption>
              {availableConsumables.map((item) => <NativeSelectOption key={item.itemTypeId} value={item.itemTypeId}>
                {item.typeCode} · {item.assetName}
              </NativeSelectOption>)}
            </SelectField>
            <QuantityField label="Quantity used" name={`quantity_${useItemId}`}
              max={useItem?.availableQuantity} required
              whole={isWholeNumberUnit(useItem?.unit ?? "")} />
            <TextField label="Storage Location" name="use_storage_location" readOnly
              value={useItem?.storageLocations ?? ""}
              placeholder={useItem ? "Not assigned" : "Select Asset Code first"} />
            <TextField label="Available Units" name="use_available_units" readOnly
              value={useItem ? `${useItem.availableQuantity} ${useItem.unit}` : ""}
              placeholder="Select Asset Code first" />
          </> : selectedConsumables.map((item) => <FormGrid className="sm:col-span-2 xl:grid-cols-2" key={item.itemTypeId}>
            <input name="item_type_id" type="hidden" value={item.itemTypeId} />
            <TextField label="Asset Code" name={`use_asset_code_${item.itemTypeId}`} readOnly
              value={`${item.typeCode} · ${item.assetName}`} />
            <QuantityField label="Quantity used"
              name={`quantity_${item.itemTypeId}`} max={item.availableQuantity} required
              whole={isWholeNumberUnit(item.unit)} />
            <TextField label="Storage Location" name={`use_storage_location_${item.itemTypeId}`} readOnly
              value={item.storageLocations} placeholder="Not assigned" />
            <TextField label="Available Units" name={`use_available_units_${item.itemTypeId}`} readOnly
              value={`${item.availableQuantity} ${item.unit}`} />
          </FormGrid>)}
          <TextField label="Operator" name="operator_name" value={operatorName} readOnly required />
          <TextField label="Used on" name="consumed_on" type="date" defaultValue={today} max={today} required />
          <TextField label="Remark" name="remark" />
        </FormGrid>
        {!(action === "consume-single" ? availableConsumables : selectedConsumables).length ?
          <p className="text-sm text-muted-foreground">No available consumables selected.</p> : null}
      </ActionForm>
    </FormSection> : null}

    {action === "adjust" ? <FormSection title="Record Unit ID loss"
      description="Select one lost Non Consumable Unit ID. Company on-hand falls by one and its last known holder stays in history."
      width="wide">
      <ActionForm action={recordDepartmentAssetLossAction} disabled={!movableAssets.length}
        storeCode={store.code} submitLabel="Record Loss">
        <FormGrid className="xl:grid-cols-2">
          <SelectField label="Unit ID" name="asset_code" required>
            <NativeSelectOption value="">Select Unit ID</NativeSelectOption>
            {movableAssets.map((item) => <NativeSelectOption key={item.assetCode} value={item.assetCode}>
              {item.assetCode} · {item.assetName} · {item.holderName || item.holderType}
            </NativeSelectOption>)}
          </SelectField>
          <TextField label="Loss details" name="remark" required />
        </FormGrid>
      </ActionForm>
    </FormSection> : null}

    {store.kind === "QUALITY" ? <>
      {action === "gauge-create" ? <FormSection title="Combine two gauges"
        description="Give two individually identified gauges one Set ID for joint movement. Each Unit ID keeps its own calibration record."
        width="wide">
        <ActionForm action={createQualityGaugeSetAction} storeCode={store.code} submitLabel="Create Gauge Set">
          <FormGrid className="xl:grid-cols-2">
            <TextField label="Set name" name="set_name" required />
            <SelectField label="First gauge Unit ID" name="first_asset_code" required>
              <NativeSelectOption value="">Select first gauge</NativeSelectOption>
              {availableGauges.map((asset) => <NativeSelectOption key={asset.assetCode} value={asset.assetCode}>{asset.assetCode} · {asset.assetName}</NativeSelectOption>)}
            </SelectField>
            <SelectField label="Second gauge Unit ID" name="second_asset_code" required>
              <NativeSelectOption value="">Select second gauge</NativeSelectOption>
              {availableGauges.map((asset) => <NativeSelectOption key={asset.assetCode} value={asset.assetCode}>{asset.assetCode} · {asset.assetName}</NativeSelectOption>)}
            </SelectField>
          </FormGrid>
        </ActionForm>
      </FormSection> : null}
      {action === "gauge-move" ? <FormSection title="Move a gauge set"
        description="Both member Unit IDs move together. An incomplete set cannot be moved as a set."
        width="wide">
        <ActionForm action={moveQualityGaugeSetAction} storeCode={store.code} submitLabel="Move Set">
          <FormGrid className="xl:grid-cols-2">
            <SelectField label="Set ID" name="set_id" required>
              <NativeSelectOption value="">Select complete set</NativeSelectOption>
              {gaugeSets.filter((set) => set.status === "COMPLETE").map((set) =>
                <NativeSelectOption key={set.id} value={set.id}>{set.setCode} · {set.name} · {set.assetCodes.join(" + ")}</NativeSelectOption>)}
            </SelectField>
            <DestinationFields departments={departments} machines={machines}
              storageLocations={storageLocations} store={store} vendors={vendors} />
            <TextField label="Movement note" name="remark" />
          </FormGrid>
        </ActionForm>
      </FormSection> : null}
      {action === "gauge-replace" ? <FormSection title="Replace a gauge in a set"
        description="Keep the Set ID while replacing one member. The old and new Unit IDs retain their separate history."
        width="wide">
        <ActionForm action={replaceQualityGaugeSetMemberAction} storeCode={store.code} submitLabel="Replace Member">
          <FormGrid className="xl:grid-cols-2">
            <SelectField label="Set ID" name="set_id" required value={replacementSetId}
              onValueChange={setReplacementSetId}>
              <NativeSelectOption value="">Select set</NativeSelectOption>
              {gaugeSets.map((set) => <NativeSelectOption key={set.id} value={set.id}>
                {set.setCode} · {set.name} · {set.assetCodes.join(" + ")}
              </NativeSelectOption>)}
            </SelectField>
            <SelectField key={replacementSetId} label="Member to replace" name="old_asset_code" required>
              <NativeSelectOption value="">Select member Unit ID</NativeSelectOption>
              {(replacementSet?.assetCodes ?? []).map((assetCode) =>
                <NativeSelectOption key={assetCode} value={assetCode}>{assetCode}</NativeSelectOption>)}
            </SelectField>
            <SelectField label="New gauge Unit ID" name="new_asset_code" required>
              <NativeSelectOption value="">Select replacement</NativeSelectOption>
              {availableGauges.map((asset) =>
                <NativeSelectOption key={asset.assetCode} value={asset.assetCode}>
                  {asset.assetCode} · {asset.assetName}
                </NativeSelectOption>)}
            </SelectField>
          </FormGrid>
        </ActionForm>
      </FormSection> : null}
      {action === "gauge-disband" ? <FormSection title="Disband a gauge set"
        description="End joint movement for this set. Each gauge keeps its Unit ID and history, and can then move separately."
        width="wide">
        <ActionForm action={disbandQualityGaugeSetAction} storeCode={store.code} submitLabel="Disband Set">
          <SelectField label="Set ID" name="set_id" required>
            <NativeSelectOption value="">Select set</NativeSelectOption>
            {gaugeSets.map((set) => <NativeSelectOption key={set.id} value={set.id}>
              {set.setCode} · {set.name} · {set.assetCodes.join(" + ")}
            </NativeSelectOption>)}
          </SelectField>
          <label className="flex items-center gap-2 text-sm">
            <input className="size-4 accent-primary" required type="checkbox" />
            I understand these gauges will no longer move as one set.
          </label>
        </ActionForm>
      </FormSection> : null}
    </> : null}
  </div>
}
