import type { Metadata } from "next";
import { BillingCounter } from "@/components/billing-counter";

export const metadata: Metadata = { title: "Billing counter", robots: { index: false, follow: false } };

/** Billing counter for one shop: /billing/<shop id>. */
export default async function ShopBillingPage({ params }: { params: Promise<{ shop: string }> }) {
  return <BillingCounter shopId={(await params).shop} />;
}
