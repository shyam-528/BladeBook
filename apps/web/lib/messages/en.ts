import { shop } from "@/lib/shop";

/**
 * English message catalogue.
 *
 * Every user-facing string lives here so a Tamil catalogue can be added
 * later (see ./index.ts). Keys are nested by area; `t()` resolves dotted
 * paths such as "home.hero.title".
 *
 * Placeholders in braces, e.g. "{reference}", are filled by `t(key, values)`.
 * Shop facts are not copied here: values that come from docs/SHOP.md are
 * imported from "@/lib/shop" so there is one source of truth.
 */
export const en = {
  meta: {
    title: "HoneyGlow | BladeBook",
    description: "HoneyGlow barber shop in Walajapet, Ranipet. Online booking is coming soon.",
  },
  common: {
    skipToContent: "Skip to main content",
    loading: "Loading",
    retry: "Try again",
    cancel: "Cancel",
    continue: "Continue",
    close: "Close",
    /** Short weekday labels, Monday-first order is decided by the layout. */
    weekdays: {
      sun: "Sun",
      mon: "Mon",
      tue: "Tue",
      wed: "Wed",
      thu: "Thu",
      fri: "Fri",
      sat: "Sat",
    },
    time: {
      am: "AM",
      pm: "PM",
    },
  },
  home: {
    meta: {
      title: `Haircuts and beard trims | ${shop.name}`,
      description: `Book a chair or walk in at ${shop.name}, ${shop.address}. Open ${shop.hours}, closed ${shop.closedDay}.`,
    },
    hero: {
      eyebrow: "Barber shop in Walajapet",
      title: "Haircuts and beard trims.",
      intro: "Walk in or book your chair.",
      bookCta: "Book a slot",
      queueCta: "Join walk-in queue",
      hours: `Open ${shop.hours} · closed ${shop.closedDay}`,
      photoPlaceholder: "[DEV PLACEHOLDER: real shop hero photo]",
    },
    services: {
      heading: "Popular services",
      seeAll: "See all services",
      priceDuration: "{price} · {minutes} min",
      book: "Book",
      bookService: "Book {service}",
      loading: "Loading services",
      emptyTitle: "Services are being updated",
      emptyDescription: `Call ${shop.phoneDisplay} and we will tell you what is available today.`,
      errorTitle: "Services could not load",
      errorDescription: `Try again, or call the shop on ${shop.phoneDisplay}.`,
    },
    barbers: {
      heading: "Your barber",
      seeAll: "See barbers",
      loading: "Loading barbers",
      emptyTitle: "Our team is being updated",
      emptyDescription: `Call ${shop.phoneDisplay} to check who is in today.`,
      errorTitle: "Barbers could not load",
      errorDescription: `Try again, or call the shop on ${shop.phoneDisplay}.`,
    },
    gallery: {
      heading: "Gallery",
      placeholderTile: "[DEV PLACEHOLDER: work photo {number}]",
      placeholderNote:
        "[DEV PLACEHOLDER: consented work photos appear here once the owner supplies them]",
    },
    reviews: {
      heading: "Reviews",
      emptyTitle: "No reviews yet",
      emptyDescription: "Reviews from customers will appear here once they are shared.",
      placeholder:
        "[DEV PLACEHOLDER: no reviews yet - stars are never shown without a real review]",
    },
    findUs: {
      heading: "Find us",
      mapPlaceholder: "[DEV PLACEHOLDER: map - the owner has not verified a pin yet]",
      directions: "Directions",
      hoursHeading: "Hours",
      hoursOpen: `Open ${shop.hours}`,
      hoursClosed: `Closed ${shop.closedDay}`,
      contactHeading: "Contact",
      call: `Call ${shop.phoneDisplay}`,
      whatsapp: "WhatsApp",
    },
  },
  services: {
    meta: {
      title: `Services and prices | ${shop.name}`,
      description: `Prices and durations for every service at ${shop.name}, ${shop.address}. Open ${shop.hours}, closed ${shop.closedDay}.`,
    },
    page: {
      title: "Services",
      intro: "Prices and durations for every service.",
    },
    list: {
      heading: "All services",
    },
    categories: {
      label: "Service categories",
      all: "All services",
      other: "Other services",
    },
    priceDuration: "{price} · {minutes} min",
    book: "Book",
    bookService: "Book {service}",
    loading: "Loading services",
    emptyTitle: "No services are listed right now",
    emptyDescription: `Call ${shop.phoneDisplay} and we will tell you what is available today.`,
    errorTitle: "Services could not load",
    errorDescription: `Try again, or call the shop on ${shop.phoneDisplay}.`,
  },
  barbers: {
    meta: {
      title: `Meet the barbers | ${shop.name}`,
      description: `Meet the barbers at ${shop.name}, ${shop.address}. See each barber's services and working days. Open ${shop.hours}, closed ${shop.closedDay}.`,
    },
    page: {
      title: "Barbers",
      intro: "Meet the team, the services they perform and the days they work.",
    },
    list: {
      heading: "Our barbers",
    },
    loading: "Loading barbers",
    photoAlt: "Photo of {name}",
    photoPlaceholder: "[DEV PLACEHOLDER: staff photo]",
    skills: {
      label: "Services",
      placeholder: "[DEV PLACEHOLDER: services could not load]",
      emptyPlaceholder: "[OWNER INPUT NEEDED: services for this barber]",
      unavailable: "Services are unavailable right now.",
    },
    workingDays: {
      label: "Working days",
      placeholder: "[DEV PLACEHOLDER: working hours could not load]",
      emptyPlaceholder: "[OWNER INPUT NEEDED: working days]",
      unavailable: "Working hours are unavailable right now.",
      closedDayNote: `Shop closed on ${shop.closedDay}.`,
    },
    holidays: {
      heading: "Upcoming closures",
    },
    nextFree: {
      label: "Next free slot",
      comingSoon: "Coming soon",
      description: `Online booking is not live yet. Call ${shop.phoneDisplay} to check today's times.`,
    },
    bookWith: "Book with {name}",
    emptyTitle: "No barbers are listed yet",
    emptyDescription: `Call ${shop.phoneDisplay} and we will tell you who is in today.`,
    errorTitle: "Barbers could not load",
    errorDescription: `Try again, or call the shop on ${shop.phoneDisplay}.`,
  },
  gallery: {
    meta: {
      title: `Gallery | ${shop.name}`,
      description: `Work photos from ${shop.name}, ${shop.address}. Published only with customer consent.`,
    },
    page: {
      title: "Gallery",
      intro: "A look at the work we do.",
      consentNote: "Photos are published only with customer consent.",
    },
    list: {
      heading: "Work photos",
    },
    filters: {
      label: "Filter photos by service",
      all: "All",
    },
    groups: {
      untagged: "More work",
    },
    loading: "Loading gallery",
    emptyTitle: "No photos published yet",
    emptyDescription: "Work photos are coming soon. They appear here once the owner publishes them.",
    emptyAction: "See services",
    devTile: "[DEV PLACEHOLDER: work photo {number}]",
    devNote: "[DEV PLACEHOLDER: no consented work photos supplied yet]",
    devMissingPhoto: "[DEV PLACEHOLDER: photo not supplied for this item]",
    errorTitle: "Photos could not load",
    errorDescription: `Try again, or call the shop on ${shop.phoneDisplay}.`,
  },
  site: {
    nav: {
      mainLabel: "Main",
      home: "Home",
      services: "Services",
      barbers: "Barbers",
      gallery: "Gallery",
      contact: "Contact",
    },
    actions: {
      bookNow: "Book now",
      book: "Book",
      call: "Call",
      callShop: "Call the shop",
      directions: "Directions",
      whatsapp: "WhatsApp",
    },
    header: {
      logoPlaceholder: "[DEV PLACEHOLDER: logo]",
    },
    footer: {
      exploreLabel: "Explore",
      policiesLabel: "Policies",
      hours: "Open {hours}. Closed {closedDay}.",
    },
    bottomBar: {
      label: "Quick actions",
    },
    book: {
      title: "Book a chair",
      description: "Online booking is not live yet. Call the shop and we will find you a slot.",
      devPlaceholder: "[DEV PLACEHOLDER: the booking flow arrives in Phase 3]",
    },
    policies: {
      pending: "This policy is being updated. Ask at the shop for the current rules.",
      devPlaceholder: "[DEV PLACEHOLDER: approved policy text required]",
      privacy: "Privacy policy",
      cancellation: "Cancellation policy",
      refund: "Refund policy",
      terms: "Terms of service",
    },
  },
  states: {
    loading: {
      title: "Loading",
      description: "Please wait while this page loads.",
    },
    notFound: {
      title: "Page not found",
      description: "The page you are looking for does not exist or has moved.",
      action: "Back to home",
    },
    error: {
      title: "Something went wrong",
      description: "This page could not load. Try again, or call the shop if it keeps happening.",
      retry: "Try again",
      reference: "Reference: {reference}",
    },
    empty: {
      title: "Nothing here yet",
      description: "There is nothing to show right now.",
    },
  },
  dev: {
    galleryTitle: "Component gallery",
    galleryDescription:
      "Development-only preview of the base components and their variants. This route is not part of the production site.",
    buttons: "Buttons",
    inputs: "Inputs and labels",
    badges: "Badges",
    alerts: "Alerts",
    cards: "Cards",
    dialog: "Dialog",
    feedback: "Loading, empty and error states",
    dialogTitle: "Example dialog",
    dialogDescription:
      "Focus moves into the dialog, Escape closes it, and focus returns to the trigger.",
    openDialog: "Open dialog",
    inputLabel: "Mobile number",
    inputHint: "We use this only for your booking.",
    inputError: "Enter a 10-digit mobile number.",
    cardTitle: "Card heading",
    cardDescription: "Card description text.",
    cardBody: "Cards group related content with a 6 px corner radius and a 1 px hairline border.",
    emptyTitle: "No items yet",
    emptyDescription: "When there is something to show, it appears here.",
    emptyAction: "Try again later",
    alertTitle: "Heads up",
    alertBody: "This is a neutral message with no action required.",
    alertErrorTitle: "Something failed",
    alertErrorBody:
      "A destructive alert is announced immediately and never relies on colour alone.",
  },
} as const;
