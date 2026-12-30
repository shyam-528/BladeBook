"use client";
import Image from "next/image";
import type { ReactNode } from "react";
import { ArrowUpRight, Clock3, MapPin, Phone, Scissors } from "lucide-react";
import { Message, useShopText } from "@/lib/messages/customer";
import { shop } from "@/lib/shop";

import "./visit.css";

export function VisitLayout({
  children,
  history = false,
}: {
  children: ReactNode;
  history?: boolean;
}) {
  const details = useShopText();
  return (
    <main id="main-content" tabIndex={-1} className="visit-page">
      <div className="visit-layout">
        <div className="visit-sheet">
          <header className="visit-heading">
            <h1>
              <Message id={history ? "myBookings.title" : "booking.title"} />
            </h1>
            <p>
              <Message id={history ? "myBookings.intro" : "booking.intro"} />
            </p>
          </header>
          {children}
        </div>
        <aside className="visit-shop">
          <div className="visit-photo">
            <Image
              alt=""
              src="/barber/brush.jpg"
              sizes="(min-width: 960px) 365px, 600px"
              fill
              className="object-cover"
            />
            <div>
              <Scissors aria-hidden size={23} />
              <h2>{shop.name}</h2>
            </div>
          </div>
          <div className="visit-info">
            <div>
              <MapPin aria-hidden />
              <div>
                <h3>
                  <Message id="home.findUs.heading" />
                </h3>
                <p>{details.address}</p>
                <a href={shop.directionsHref} target="_blank" rel="noopener noreferrer">
                  <Message id="site.actions.directions" />
                  <ArrowUpRight size={16} aria-hidden />
                </a>
              </div>
            </div>
            <div>
              <Clock3 aria-hidden />
              <div>
                <h3>
                  <Message id="home.findUs.hoursHeading" />
                </h3>
                <p>
                  <Message id="home.findUs.hoursOpen" />
                  <br />
                  <Message id="home.findUs.hoursClosed" />
                </p>
              </div>
            </div>
            <div>
              <Phone aria-hidden />
              <div>
                <h3>
                  <Message id="site.actions.callShop" />
                </h3>
                <a href={shop.phoneHref}>{shop.phoneDisplay}</a>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
