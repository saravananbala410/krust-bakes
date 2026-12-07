import type { Metadata } from "next";
import { BillingCounter } from "@/components/billing-counter";

export const metadata: Metadata = { title: "Billing counter", robots: { index: false, follow: false } };

/** In-store billing counter for staff. */
export default function BillingPage() {
  return <BillingCounter />;
}
