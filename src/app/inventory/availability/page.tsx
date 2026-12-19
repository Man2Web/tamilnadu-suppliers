import { redirect } from "next/navigation";

// Stock availability showed the same numbers as Products. Products now shows every count
// (owned, in godown, on rent, damaged, missing), so old links land there.
export default function StockAvailabilityPage() {
  redirect("/inventory/products");
}
