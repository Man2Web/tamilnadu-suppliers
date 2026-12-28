import { redirect } from "next/navigation";

// Finished bills are a tab of the Bills page now; old links and bookmarks still work.
export default function FinishedBillsPage() {
  redirect("/bills?show=finished");
}
