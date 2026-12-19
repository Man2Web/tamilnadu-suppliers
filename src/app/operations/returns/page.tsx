import { redirect } from "next/navigation";

// Returns are recorded on the bill page ("Goods coming back"). Damaged and missing
// goods are listed on the Shortages page, so old links and bookmarks land there.
export default function ReturnsPage() {
  redirect("/shortages");
}
