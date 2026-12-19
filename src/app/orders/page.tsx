import { redirect } from "next/navigation";

// Orders and Quotations were the same records. The Quotations page now opens on
// the ones not billed yet, so old links and bookmarks land there.
export default function OrdersPage() {
  redirect("/quotations");
}
