// "Offer ride" on a rider's request always asks first, with two choices:
//   • Offer ride for $X        — a plain offer at the rider's own price (never the price picker)
//   • Suggest a different price — the only way into the price picker
// If the rider left the price open there's no price to offer, so the only choice is to suggest one.
import { Alert } from 'react-native';
import { formatMoney } from '@/services/offers';

export function promptRideOffer(opts: {
  riderName?: string | null;
  /** The rider's asked price; null/0 when they left it open. */
  price: number | null | undefined;
  /** Route limits, kept for callers; the rider's own price is offered as-is (the server checks it). */
  min?: number;
  max?: number | null;
  /** Send the offer at this price. */
  onOffer: (amount: number) => void;
  /** Open the price picker. */
  onAskDifferentPrice: () => void;
}) {
  const price = typeof opts.price === 'number' && opts.price > 0 ? Math.round(opts.price * 100) / 100 : null;
  const who = opts.riderName?.trim().split(/\s+/)[0] || 'this rider';

  if (price == null) {
    Alert.alert(
      'Offer a ride?',
      `${who.charAt(0).toUpperCase() + who.slice(1)} left the price open, so suggest a price for the ride.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Suggest a price', onPress: opts.onAskDifferentPrice },
      ],
    );
    return;
  }

  Alert.alert(
    'Offer a ride?',
    `Offer to drive ${who} for their price of ${formatMoney(price)}, or suggest a different price. They can accept or decline.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Suggest a different price', onPress: opts.onAskDifferentPrice },
      { text: `Offer ride for ${formatMoney(price)}`, onPress: () => opts.onOffer(price) },
    ],
  );
}
