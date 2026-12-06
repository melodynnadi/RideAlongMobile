// How riders pay, and the wording every payment screen uses.
//
// Booking a seat or posting a request places a hold on the rider's card (a Stripe
// authorization). The rider is charged the moment the ride is confirmed: a driver accepts,
// or the rider accepts a driver's offer (server services/rideCharges.js). If nobody confirms,
// the hold is released and nothing is paid. A request waiting more than 6 days gets its hold
// renewed automatically (server services/holdRenewal.js).
//
// Cancelling a charged ride refunds it under the cancellation policy. Refunds never include
// the card processing fee, which the card network keeps.
import { formatMoney } from '@/services/offers';

/** Booking or requesting: the card is held now and charged at confirmation. */
export const HOLD_EXPLAINER =
  "We hold this amount on your card now and charge it once your ride is confirmed. If it isn't confirmed, the hold is released and you pay nothing.";

/** Accepting a driver's offer confirms the ride, so it's a charge. */
export const CHARGE_EXPLAINER =
  "You're charged now that your ride is confirmed. If it's cancelled, you're refunded under our cancellation policy, minus the card processing fee.";

/** The cancellation policy in one sentence, for cancel prompts and receipts. */
export const CANCELLATION_POLICY =
  'Cancel more than 48 hours before pickup for a refund. Between 2 and 48 hours, half the ride fare goes to your driver; under 2 hours, the full fare. Refunds never include the card processing fee.';

/**
 * After a cancellation: what happened to the rider's money, from the server's cancel
 * response (`payment`: { mode, refunded, cancellationFee, processingFeeKept }, dollars).
 */
export function cancelledPaymentText(payment?: { mode?: string; refunded?: number; cancellationFee?: number; processingFeeKept?: number } | null): string {
  if (!payment || payment.mode === 'released' || payment.mode === 'none') {
    return 'Your ride has been cancelled and the hold on your card released. Your bank may take a few days to remove it.';
  }
  if (payment.mode === 'fee_captured') {
    return `Your ride has been cancelled. A ${formatMoney(payment.cancellationFee ?? 0)} cancellation fee was charged and the rest of the hold released.`;
  }
  const fee = payment.cancellationFee ? ` A ${formatMoney(payment.cancellationFee)} cancellation fee went to your driver.` : '';
  const processing = payment.processingFeeKept ? ` The ${formatMoney(payment.processingFeeKept)} card processing fee isn't refundable.` : '';
  return `Your ride has been cancelled and ${formatMoney(payment.refunded ?? 0)} refunded to your card.${fee}${processing} Refunds take 5–10 business days to show.`;
}

/** A hold the server couldn't renew automatically; the rider confirms it in the app. */
export const isHoldFailed = (raw: any) => String(raw?.paymentStatus || '').toLowerCase() === 'hold_failed';

// Holds expire after about 7 days; the server renews them at 6. Reuse only fresher ones.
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
  if (status !== 'authorized') return false;
  const asked = requestedPrice(raw);
  if (offerPrice != null && (asked == null || Math.abs(offerPrice - asked) >= 0.01)) return false;
  const placedAt = millis(raw.paymentRenewedAt) ?? millis(raw.paymentAuthorizedAt) ?? millis(raw.createdAt);
  return placedAt != null && Date.now() - placedAt < MAX_HOLD_AGE_MS;
}

/** The confirm prompt before accepting an offer (accepting confirms the ride and charges it). */
export function acceptOfferPrompt(opts: { driverName?: string | null; offerPrice?: number | null; raw: any; reuse: boolean }) {
  const who = opts.driverName || 'This driver';
  const asked = requestedPrice(opts.raw);
  const price = opts.offerPrice ?? asked;
  const priceText = price != null ? ` for ${formatMoney(price)}` : '';
  const charge = `Accepting confirms the ride, so your card is charged${price != null ? ` ${formatMoney(price)} plus fees` : ''} now. If it's cancelled, you're refunded under our cancellation policy, minus the card processing fee.`;

  if (opts.reuse) {
    return {
      title: 'Accept this ride?',
      message: `${who} will drive you${priceText}.\n\n${charge}`,
      confirmLabel: 'Accept and pay',
    };
  }
  const hadHold = !!opts.raw?.paymentIntentId;
  const changed = price != null && asked != null && Math.abs(price - asked) >= 0.01;
  const why = changed
    ? `${who} offered to drive you${priceText} (you asked ${formatMoney(asked!)}), so you'll confirm the new price.`
    : `${who} will drive you${priceText}.`;
  const release = hadHold
    ? ' We release the hold from your original request right away, so you only pay once. Your bank may take a few days to remove it from your statement.'
    : '';
  return {
    title: 'Accept this ride?',
    message: `${why}${release}\n\n${charge}`,
    confirmLabel: 'Continue',
  };
}
