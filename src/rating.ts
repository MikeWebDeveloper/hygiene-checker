import type { Establishment } from "./types";

export type RatingTone = "excellent" | "good" | "caution" | "risk" | "neutral";

export function numericRating(value: string): number | null {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && String(parsed) === value.trim() ? parsed : null;
}

export function ratingTone(value: string): RatingTone {
  const numeric = numericRating(value);
  const normalized = value.toLowerCase();

  if (numeric !== null) {
    if (numeric >= 5) return "excellent";
    if (numeric === 4) return "good";
    if (numeric === 3) return "caution";
    return "risk";
  }

  if (normalized.includes("pass")) return "excellent";
  if (normalized.includes("improvement") || normalized.includes("awaiting")) return "risk";
  if (normalized.includes("exempt")) return "neutral";

  return "neutral";
}

export function isRiskRating(value: string): boolean {
  return ratingTone(value) === "risk";
}

export function establishmentVerdict(establishment: Establishment): string {
  const tone = ratingTone(establishment.RatingValue);

  if (establishment.NewRatingPending) return "New rating pending";
  if (tone === "excellent") return "Strong hygiene record";
  if (tone === "good") return "Generally solid";
  if (tone === "caution") return "Read before ordering";
  if (tone === "risk") return "Consider skipping";

  return "Check the details";
}

export function formatAddress(establishment: Establishment): string {
  return [
    establishment.AddressLine1,
    establishment.AddressLine2,
    establishment.AddressLine3,
    establishment.AddressLine4,
    establishment.PostCode,
  ]
    .filter(Boolean)
    .join(", ");
}

export function formatDistance(distance: number | null): string {
  if (distance === null) return "Distance unavailable";
  if (distance < 0.1) return `${Math.round(distance * 1760)} yd`;
  return `${distance.toFixed(distance < 1 ? 2 : 1)} mi`;
}

export function formatDate(value: string | null): string {
  if (!value) return "Date unavailable";

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

export function formatRatingValue(value: string): string {
  if (!value) return "";
  if (value === "AwaitingInspection") return "Awaiting Inspection";
  if (value === "AwaitingPublication") return "Awaiting Publication";
  if (value === "AwaitingRating") return "Awaiting Rating";
  return value;
}
