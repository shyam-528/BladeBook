import type { Metadata } from "next";

import { GallerySection } from "@/components/admin/manage/gallery-section";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("admin.manage.gallery.title"),
};

export const instant = false;

export default async function ManageGalleryPage() {
  await requireAdminArea("manage");

  return <GallerySection />;
}
