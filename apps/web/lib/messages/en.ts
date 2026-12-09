/**
 * English message catalogue.
 *
 * Every user-facing string lives here so a Tamil catalogue can be added
 * later (see ./index.ts). Keys are nested by area; `t()` resolves dotted
 * paths such as "home.title".
 *
 * Placeholders in braces, e.g. "{reference}", are filled by `t(key, values)`.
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
  },
  home: {
    eyebrow: "BladeBook development build",
    title: "HoneyGlow",
    intro:
      "The HoneyGlow storefront and booking experience are being built. This page is a development placeholder, not the final shop website.",
    placeholder:
      "[DEV PLACEHOLDER: real services, photos and booking content arrive in Phase 2. No reviews, prices or statistics are shown until they are real.]",
    contactLabel: "Shop contact",
    address: "CNR School opposite, Walajapet, Ranipet",
    phoneDisplay: "+91 95383 29732",
    hours: "Open 7:00 AM to 8:00 PM. Closed Tuesday.",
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
