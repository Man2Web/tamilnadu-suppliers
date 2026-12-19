import { redirect } from "next/navigation";

// Gate passes are printed from the Reprint page (Gate passes tab) or from the bill
// page (Gate pass button), so old links and bookmarks land on the Reprint tab.
export default function GatePassesPage() {
  redirect("/reprint?tab=gatepasses");
}
