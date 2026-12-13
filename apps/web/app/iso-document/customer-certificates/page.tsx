import { redirect } from "next/navigation"

import { pfasCertificate } from "@/lib/customer-certificates/definitions"

// Old shared register: each certificate kind now has its own submodule.
export default function CustomerCertificatesPage() {
  redirect(pfasCertificate.href)
}
