import { cache } from "react";
import { AppointmentPanel, PriceList } from "@/components/home/appointment-panel";
import { getPublishedServices } from "@/lib/data/catalogue";
import { getPublicBarberDirectory } from "@/lib/data/staff";
import { getPublishedGallery } from "@/lib/data/gallery";
import { PopularServicesView } from "@/components/home/popular-services";
import { ServicesView } from "@/components/services/services-list";
import { GalleryView } from "@/components/gallery/gallery";

const publishedMenu = cache(() => getPublishedServices());

export async function PopularServicesSection() {
  const result = await publishedMenu();
  return (
    <PopularServicesView
      result={result.status === "ok" ? { status: "ok", data: result.data.slice(0, 4) } : result}
    />
  );
}

export async function AppointmentSection() {
  const [menu, staff] = await Promise.all([publishedMenu(), getPublicBarberDirectory()]);
  return (
    <AppointmentPanel
      services={menu.status === "ok" ? menu.data : []}
      barbers={
        staff.status === "ok" &&
        menu.status === "ok" &&
        staff.data.barbers.every((barber) => barber.skills !== null)
          ? staff.data.barbers.map(({ id, displayName, skills }) => ({
              id,
              displayName,
              serviceIds: skills?.map((skill) => skill.id) ?? [],
            }))
          : null
      }
    />
  );
}

export async function PriceSection() {
  const menu = await publishedMenu();
  return menu.status === "ok" && menu.data.length ? <PriceList services={menu.data} /> : null;
}

/** Server wrapper: reads the public catalogue, then hands the result to the view. */
export async function ServicesSection() {
  const result = await publishedMenu();

  return <ServicesView result={result} />;
}

/** Server wrapper: reads the public gallery, then hands the result to the view. */
export async function GallerySection({ nodeEnv }: { nodeEnv: string | undefined }) {
  const result = await getPublishedGallery();

  return <GalleryView result={result} nodeEnv={nodeEnv} />;
}
