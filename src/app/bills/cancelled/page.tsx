import { redirect } from "next/navigation";

// Cancelled bills are a tab of the Bills page now; old links and bookmarks still work.
export default function CancelledBillsPage() {
  redirect("/bills?show=cancelled");
}
