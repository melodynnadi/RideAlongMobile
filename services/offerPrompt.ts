// "Offer ride" on a rider's request: a plain offer at the rider's own price, like before
// bargaining existed. Suggesting a different price is opt-in ("Ask for a different price").
import { Alert } from 'react-native';
import { formatMoney } from '@/services/offers';

export function promptRideOffer(opts: {
  riderName?: string | null;
  /** The rider's asked price; null/0 when they left it open. */
  price: number | null | undefined;
  min: number;
  max: number | null;
  /** Send the offer at this price. */
  onOffer: (amount: number) => void;
  /** Open the price picker. */
  onAskDifferentPrice: () => void;
}) {
  const price = typeof opts.price === 'number' && opts.price > 0 ? Math.round(opts.price * 100) / 100 : null;
  const inRange = price != null && price >= opts.min && (opts.max == null || price <= opts.max);
  // No usable price to offer as-is (left open, or outside this route's limits): pick one.
  if (!inRange) {
    opts.onAskDifferentPrice();
    return;
  }
  const who = opts.riderName?.trim().split(/\s+/)[0] || 'this rider';
  Alert.alert(
    'Offer a ride?',
    `Offer to drive ${who} for their price of ${formatMoney(price)}. They can accept or decline.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Ask for a different price', onPress: opts.onAskDifferentPrice },
      { text: `Offer ride for ${formatMoney(price)}`, onPress: () => opts.onOffer(price) },
    ],
  );
}
