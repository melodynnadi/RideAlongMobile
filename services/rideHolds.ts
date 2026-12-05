// Card holds on ride requests, and how accepting a driver's offer uses them.
//
// Posting a ride request places a hold (a Stripe authorization, manual capture) on the
// rider's card. The card is only charged when the ride is marked complete (functions/index.js
// captures on COMPLETED), or by the late-cancellation fee. Every screen that asks a rider to
// accept an offer should explain the hold with the wording here, so nobody thinks they're
// paying twice.
import { formatMoney } from '@/services/offers';

/** Shown wherever a rider authorizes or reuses a hold. */
export const HOLD_EXPLAINER =
  "This is a hold, not a charge. You're only charged once the ride is complete (or if you cancel within 48 hours of it).";

/** Set by the server for rides booked more than 3 days out: it holds the card 72h before pickup. */
export type HoldTiming = { holdDeferred?: boolean; holdAt?: string | null };

/** Tells the rider when a deferred hold happens. Empty when the hold was placed now. */
export function deferredHoldText(timing?: HoldTiming | null): string {
  if (!timing?.holdDeferred) return '';
  const at = timing.holdAt ? new Date(timing.holdAt) : null;
  const day = at && Number.isFinite(at.getTime())
    ? ` (${at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })})`
    : '';
  return `Nothing is held on your card yet. We'll place the hold 3 days before your ride${day}.`;
}

/** A hold the server couldn't place automatically; the rider confirms it in the app. */
export const isHoldFailed = (raw: any) => String(raw?.paymentStatus || '').toLowerCase() === 'hold_failed';

// Card holds typically expire after about 7 days; reuse only fresher ones.
const MAX_HOLD_AGE_MS = 6 * 24 * 60 * 60 * 1000;

const num = (v: any): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v.replace(/[^0-9.]/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** The price the rider asked for on their request. */
export function requestedPrice(raw: any): number | null {
  return num(raw?.contributionAmount) ?? num(raw?.maxPrice) ?? num(raw?.estimatedFare) ?? num(raw?.price);
}

function millis(v: any): number | null {
  if (!v) return null;
  if (typeof v?.toMillis === 'function') return v.toMillis();
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}

/**
 * Whether accepting an offer can use the hold placed when the request was posted:
 * there is one, it's still authorized, it's recent enough not to have expired,
 * and the driver's price equals what the rider asked (so the hold covers it).
 */
export function canReuseHold(raw: any, offerPrice: number | null | undefined): boolean {
  if (!raw?.paymentIntentId) return false;
  const status = String(raw.paymentStatus || 'authorized').toLowerCase();
  if (status !== 'authorized' && status !== 'hold_scheduled') return false;
  const asked = requestedPrice(raw);
  if (offerPrice != null && (asked == null || Math.abs(offerPrice - asked) >= 0.01)) return false;
  // Not held yet (placed 72h before the ride), so it can't have expired.
  if (status === 'hold_scheduled') return true;
  const placedAt = millis(raw.paymentAuthorizedAt) ?? millis(raw.createdAt);
  return placedAt != null && Date.now() - placedAt < MAX_HOLD_AGE_MS;
}

/** The confirm prompt before accepting an offer. */
export function acceptOfferPrompt(opts: { driverName?: string | null; offerPrice?: number | null; raw: any; reuse: boolean }) {
  const who = opts.driverName || 'This driver';
  const asked = requestedPrice(opts.raw);
  const price = opts.offerPrice ?? asked;
  const priceText = price != null ? ` for ${formatMoney(price)}` : '';

  if (opts.reuse) {
    return {
      title: 'Accept this ride?',
      message: `${who} will drive you${priceText}.\n\n${HOLD_EXPLAINER}`,
      confirmLabel: 'Accept ride',
    };
  }
  const hadHold = !!opts.raw?.paymentIntentId;
  const changed = price != null && asked != null && Math.abs(price - asked) >= 0.01;
  const why = changed
    ? `${who} offered to drive you${priceText} (you asked ${formatMoney(asked!)}), so the hold needs to match the new price.`
    : hadHold
      ? `${who} will drive you${priceText}. Holds only last about a week, so we'll place a fresh one for this ride.`
      : `${who} will drive you${priceText}. To accept, we'll place a hold on your card for this ride.`;
  const release = hadHold
    ? ' As soon as you accept, we release your original hold, so you\'re never charged twice. Your bank may take a few days to remove it from your statement.'
    : '';
  return {
    title: 'Accept this ride?',
    message: `${why}${release}\n\n${HOLD_EXPLAINER}`,
    confirmLabel: 'Continue',
  };
}
