import { redirect } from "next/navigation";

// The Users page lives at /admin/users; old links and bookmarks land there.
export default function UsersPage() {
  redirect("/admin/users");
}
