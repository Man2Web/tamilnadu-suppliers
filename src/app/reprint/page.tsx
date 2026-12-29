import { redirect } from "next/navigation";

// Every bill, quotation and delivery challan prints from its own list now; old links still work.
export default async function ReprintPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tab = String((await searchParams).tab || "").toLowerCase();
  if (tab.startsWith("gate")) redirect("/operations/gate-passes");
  if (tab.startsWith("quot") || tab.startsWith("order")) redirect("/quotations?show=all");
  redirect("/bills?show=all");
}
