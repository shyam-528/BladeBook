import {
  Ban,
  Check,
  CircleCheck,
  Clock,
  RotateCcw,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { t } from "@/lib/messages";

/**
 * Money status presentation: always a text label plus an icon, never colour
 * alone (docs/UX-JOURNEYS.md §1.7, §7.1). The badge variant only reinforces it.
 *
 * Unknown database values are shown verbatim (or "Unknown" when empty) rather
 * than guessed into a known state.
 */

export type MoneyBadgeVariant = "default" | "brass" | "ink" | "oxblood" | "outline" | "muted";

export interface MoneyStatusView {
  label: string;
  variant: MoneyBadgeVariant;
  icon: LucideIcon;
}

function rawOrUnknown(value: string): string {
  return value.trim() === "" ? t("admin.money.unknownStatus") : value;
}

export function paymentStatusView(status: string): MoneyStatusView {
  switch (status) {
    case "captured":
      return { label: t("admin.money.paymentStatus.captured"), variant: "brass", icon: Check };
    case "pending":
      return { label: t("admin.money.paymentStatus.pending"), variant: "outline", icon: Clock };
    case "authorized":
      return {
        label: t("admin.money.paymentStatus.authorized"),
        variant: "outline",
        icon: Clock,
      };
    case "created":
      return { label: t("admin.money.paymentStatus.created"), variant: "muted", icon: Clock };
    case "failed":
      return { label: t("admin.money.paymentStatus.failed"), variant: "oxblood", icon: Ban };
    case "refunded":
      return {
        label: t("admin.money.paymentStatus.refunded"),
        variant: "muted",
        icon: RotateCcw,
      };
    case "partially_refunded":
      return {
        label: t("admin.money.paymentStatus.partially_refunded"),
        variant: "outline",
        icon: RotateCcw,
      };
    case "cancelled":
      return { label: t("admin.money.paymentStatus.cancelled"), variant: "muted", icon: Ban };
    default:
      return { label: rawOrUnknown(status), variant: "default", icon: ShieldAlert };
  }
}

export function refundStatusView(status: string): MoneyStatusView {
  switch (status) {
    case "processed":
      return {
        label: t("admin.money.refundStatus.processed"),
        variant: "brass",
        icon: CircleCheck,
      };
    case "pending":
      return { label: t("admin.money.refundStatus.pending"), variant: "outline", icon: Clock };
    case "failed":
      return { label: t("admin.money.refundStatus.failed"), variant: "oxblood", icon: Ban };
    default:
      return { label: rawOrUnknown(status), variant: "default", icon: ShieldAlert };
  }
}

/** A known method in the catalogue; an unknown stored value is shown as stored. */
export function methodLabel(method: string | null): string {
  switch ((method ?? "").trim().toLowerCase()) {
    case "cash":
      return t("admin.money.methods.cash");
    case "upi":
      return t("admin.money.methods.upi");
    case "card":
      return t("admin.money.methods.card");
    case "razorpay":
      return t("admin.money.methods.razorpay");
    case "other":
      return t("admin.money.methods.other");
    default:
      return method === null || method.trim() === "" ? t("admin.money.methods.unknown") : method;
  }
}

export function purposeLabel(purpose: string): string {
  switch (purpose) {
    case "deposit":
      return t("admin.money.purposes.deposit");
    case "full":
      return t("admin.money.purposes.full");
    case "balance":
      return t("admin.money.purposes.balance");
    case "product":
      return t("admin.money.purposes.product");
    case "other":
      return t("admin.money.purposes.other");
    default:
      return rawOrUnknown(purpose);
  }
}

export function appointmentStatusLabel(status: string): string {
  switch (status) {
    case "confirmed":
      return t("admin.money.appointmentStatus.confirmed");
    case "checked_in":
      return t("admin.money.appointmentStatus.checked_in");
    case "in_service":
      return t("admin.money.appointmentStatus.in_service");
    case "completed":
      return t("admin.money.appointmentStatus.completed");
    default:
      return rawOrUnknown(status);
  }
}

export function MoneyStatusBadge({ view }: { view: MoneyStatusView }) {
  const Icon = view.icon;

  return (
    <Badge variant={view.variant}>
      <Icon aria-hidden="true" />
      {view.label}
    </Badge>
  );
}
