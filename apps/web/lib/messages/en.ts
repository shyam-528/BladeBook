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
    title: `${shop.name} | Barber shop in ${shop.addressParts.locality}, ${shop.addressParts.region}`,
    description: `${shop.name} barber shop in ${shop.addressParts.locality}, ${shop.addressParts.region}. Book a chair or walk in. Open ${shop.hours}, closed ${shop.closedDay}.`,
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
      title: "Haircuts and beard trims",
      description: `Book a chair or walk in at ${shop.name}, ${shop.address}. Open ${shop.hours}, closed ${shop.closedDay}.`,
    },
    hero: {
      eyebrow: `Barber shop in ${shop.addressParts.locality}`,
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
      title: "Services and prices",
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
      title: "Meet the barbers",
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
      title: "Gallery",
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
    emptyDescription:
      "Work photos are coming soon. They appear here once the owner publishes them.",
    emptyAction: "See services",
    devTile: "[DEV PLACEHOLDER: work photo {number}]",
    devNote: "[DEV PLACEHOLDER: no consented work photos supplied yet]",
    devMissingPhoto: "[DEV PLACEHOLDER: photo not supplied for this item]",
    errorTitle: "Photos could not load",
    errorDescription: `Try again, or call the shop on ${shop.phoneDisplay}.`,
  },
  contact: {
    meta: {
      title: "Contact and hours",
      description: `Call, WhatsApp or visit ${shop.name} at ${shop.address}. Open ${shop.hours}, closed ${shop.closedDay}.`,
    },
    page: {
      title: "Contact & policies",
      intro: "Call, WhatsApp, get directions, check our hours and read our policies.",
    },
    contactHeading: "Contact",
    actions: {
      call: "Call",
      whatsapp: "WhatsApp",
      directions: "Directions",
    },
    mapPlaceholder: "[DEV PLACEHOLDER: map - the owner has not verified a pin yet]",
    hours: {
      heading: "Hours",
      weekdays: shop.openWeekdays,
      closed: "Closed",
    },
    channels: {
      heading: "Email and social",
      missing:
        "We do not publish an email address or social media links yet. Call or WhatsApp us instead.",
    },
    policies: {
      heading: "Policies",
      intro: "Drafts, waiting for owner and legal review.",
    },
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
      meta: {
        title: "Book a chair",
        description: `Online booking is not live yet. Call ${shop.name} on ${shop.phoneDisplay} and we will find you a slot.`,
      },
      title: "Book a chair",
      description: "Online booking is not live yet. Call the shop and we will find you a slot.",
      devPlaceholder: "[DEV PLACEHOLDER: the booking flow arrives in Phase 3]",
    },
    policies: {
      common: {
        draftTitle: "Draft - needs owner/legal review",
        draftBody:
          "This is a working draft, not approved legal text. Text in [square brackets] still needs owner or legal input, and the rules may change before launch.",
        lastUpdated: "Last updated: {date}",
        updatingNote: "This policy is being updated - contact us for details:",
        relatedHeading: "Other policies",
        contactHeading: "Questions about this policy?",
        contactBody: `Call or WhatsApp the shop on ${shop.phoneDisplay}.`,
        call: "Call the shop",
        whatsapp: "WhatsApp the shop",
      },
      privacy: {
        title: "Privacy policy",
        meta: {
          title: "Privacy policy",
          description: `How ${shop.name} collects, uses and protects your personal data.`,
        },
        intro:
          "What we do with your personal data when you use this website or book an appointment.",
        who: {
          heading: "Who we are",
          body: `${shop.name}, ${shop.address}. Phone and WhatsApp: ${shop.phoneDisplay}.`,
        },
        collect: {
          heading: "What we collect",
          name: "Your name and mobile number, which are enough to book an appointment.",
          otp: "A one-time code (OTP) sent to your mobile to check that the number is yours.",
          bookings: "Your appointments: services, barber, date and time.",
          messages: "Which messages you agreed to receive.",
        },
        why: {
          heading: "Why we use it",
          bookings: "To take, change and remember your appointments.",
          updates: "To send booking updates you agreed to.",
          records: "To keep business records and answer your questions.",
        },
        consent: {
          heading: "Consent and messages",
          body: "Booking updates and marketing messages are separate choices. Both stay off until you tick them, and you can stop marketing at any time.",
        },
        payments: {
          heading: "Payments",
          body: "You normally pay at the shop. If you pay online, Razorpay handles the payment and we never store your card or UPI details.",
        },
        sharing: {
          heading: "Sharing",
          body: "Service providers for hosting, messaging and payments process data on our behalf, and only what they need. We do not sell your personal data.",
        },
        retention: {
          heading: "How long we keep it",
          body: "[OWNER INPUT NEEDED: retention period for bookings, messages and payment records]",
        },
        rights: {
          heading: "Your choices",
          export: "You can ask for a copy of your personal data.",
          delete:
            "You can ask us to delete your personal data. Some records may be kept where the law requires it.",
          how: `Ask by phone or WhatsApp on ${shop.phoneDisplay}.`,
        },
        legal: {
          heading: "The law",
          body: "You have rights under India's Digital Personal Data Protection Act (DPDP Act) and the DPDP Rules. This draft still needs a DPDP review before launch.",
        },
        cookies: {
          heading: "Cookies and analytics",
          body: "[OWNER INPUT NEEDED: cookies and analytics used on the live site]",
        },
      },
      cancellation: {
        title: "Cancellation policy",
        meta: {
          title: "Cancellation policy",
          description: `How to cancel or reschedule an appointment at ${shop.name}, and the 2-hour rule.`,
        },
        intro: "How to change or cancel an appointment.",
        free: {
          heading: "Cancel or reschedule 2 hours before",
          body: "You can cancel or reschedule until 2 hours before your appointment at no cost. If you cancel that early, anything you paid is refunded in full.",
        },
        how: {
          heading: "How to change or cancel",
          link: "Use the manage link in your booking confirmation.",
          phone: `Or call the shop on ${shop.phoneDisplay}.`,
        },
        late: {
          heading: "Inside 2 hours",
          body: "[OWNER INPUT NEEDED: rule for cancellations less than 2 hours before the appointment]",
        },
        noShow: {
          heading: "No-shows",
          body: "[OWNER INPUT NEEDED: no-show policy]",
        },
        shopCancels: {
          heading: "If the shop has to cancel",
          body: "[OWNER INPUT NEEDED: what the shop offers when it cancels an appointment]",
        },
        payment: {
          heading: "Payment",
          body: "Pay at the shop. The shop is not GST registered, so no GST invoice is issued.",
        },
      },
      refund: {
        title: "Refund policy",
        meta: {
          title: "Refund policy",
          description: `When ${shop.name} refunds money you have paid, including the 2-hour cancellation rule.`,
        },
        intro: "When we refund money you have paid.",
        rule: {
          heading: "Full refund if you cancel 2 hours before",
          body: "If you cancel at least 2 hours before your appointment, you get a full refund of anything you paid.",
        },
        how: {
          heading: "How refunds are paid",
          body: "You normally pay at the shop, so there is often nothing to refund. If you paid online, we refund to the same payment method.",
          timing: "[OWNER INPUT NEEDED: how long a refund takes]",
        },
        late: {
          heading: "Cancellations inside 2 hours",
          body: "[OWNER INPUT NEEDED: refund rule for late cancellations]",
        },
        payment: {
          heading: "Payment",
          body: "Pay at the shop. The shop is not GST registered, so no GST invoice is issued.",
        },
      },
      terms: {
        title: "Terms of service",
        meta: {
          title: "Terms of service",
          description: `The terms for using the ${shop.name} website and booking an appointment.`,
        },
        intro: "Short terms for using this website and booking at the shop.",
        shop: {
          heading: "The shop",
          body: `${shop.name}, ${shop.address}. Phone and WhatsApp: ${shop.phoneDisplay}.`,
        },
        booking: {
          heading: "Bookings",
          body: "A booking reserves a time with a barber. You will see a confirmation when it is accepted.",
          contact:
            "Give a mobile number that is yours. We verify it with an OTP and use it for your booking updates.",
        },
        prices: {
          heading: "Prices and payment",
          body: "Prices and durations come from the shop's service list, and the booking summary shows the price before you confirm.",
          payment: "Pay at the shop. The shop is not GST registered, so no GST invoice is issued.",
        },
        changes: {
          heading: "Changes and cancellations",
          body: "Cancellations and refunds follow the cancellation policy and the refund policy.",
        },
        messages: {
          heading: "Messages",
          body: "Booking updates and marketing messages are separate choices. See the privacy policy for the detail.",
        },
        content: {
          heading: "Photos and content",
          body: "Photos on this site are published only with consent. Do not copy or reuse them.",
        },
        liability: {
          heading: "Liability",
          body: "[OWNER/LEGAL INPUT NEEDED: liability wording]",
        },
        law: {
          heading: "Governing law",
          body: "[OWNER/LEGAL INPUT NEEDED: governing law and jurisdiction]",
        },
        updates: {
          heading: "Changes to these terms",
          body: "We may update these terms. The date at the top of this page shows the latest version.",
        },
      },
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
