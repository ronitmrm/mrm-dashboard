import "server-only"

import { renderCocPdf } from "./coc-pdf"
import { renderPfasPdf } from "./pfas-pdf"
import {
  customerCertificateDefinitions,
  formReference,
  normalizeCertificateValues,
  type DefinedCertificateKind,
} from "./definitions"

/**
 * Validates browser input for one kind and returns what the register stores
 * plus a renderer for the allocated certificate number.
 * New kinds add a definition in ./definitions.ts and a case here.
 */
export function prepareCustomerCertificate(kind: DefinedCertificateKind, input: unknown) {
  switch (kind) {
    case "coc": {
      const definition = customerCertificateDefinitions.coc
      const values = normalizeCertificateValues(definition, input)
      return {
        kind,
        values,
        summary: {
          documentDate: values.completionDate,
          partNumber: values.partNumber,
          poNumber: values.poNumber,
          customerName: values.customerName,
        },
        renderPdf: (referenceNumber: string) =>
          renderCocPdf(referenceNumber, values, {
            title: definition.title,
            formReference: formReference(definition),
          }),
      }
    }
    case "pfas": {
      const definition = customerCertificateDefinitions.pfas
      const values = normalizeCertificateValues(definition, input)
      return {
        kind,
        values,
        summary: {
          documentDate: values.declarationDate,
          partNumber: values.partNumber,
          poNumber: values.poNumber,
          customerName: values.customerName,
        },
        renderPdf: (referenceNumber: string) =>
          renderPfasPdf(referenceNumber, values, {
            title: definition.title,
            formReference: formReference(definition),
          }),
      }
    }
  }
}
