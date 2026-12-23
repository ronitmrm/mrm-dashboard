export const documentControlCapabilities = {
  manage: "iso.documents.manage",
  approve: "iso.documents.approve",
} as const

export type DocumentControlAction = keyof typeof documentControlCapabilities
