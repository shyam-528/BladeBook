import { redirect } from "next/navigation";

// Keep old bookmarks useful after retiring the public staff directory.
export default function BarbersPage() {
  redirect("/services");
}
