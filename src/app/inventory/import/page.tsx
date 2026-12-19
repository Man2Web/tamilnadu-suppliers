import { redirect } from "next/navigation";

// Items are added on the Products and stock page; old records (with items) come in through
// Settings -> Import old records. Old links and bookmarks land on the Products page.
export default function InventoryImportPage() {
  redirect("/inventory/products");
}
