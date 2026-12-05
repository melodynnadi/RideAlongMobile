// Estimated savings vs. a typical rideshare (Uber/Lyft-style) trip.
// The rate is a rough estimate (same formula the driver "Post a ride" screen uses),
// so anything shown from here should be labeled as an estimate.

export const RIDESHARE_PER_MILE = 2.1;
export const RIDESHARE_BASE_FARE = 2.5;
// Straight-line distance understates driving distance. Highway trips (most RideAlong rides)
// run ~10% longer by road; kept on the low side so savings aren't overstated.
const ROAD_FACTOR = 1.1;

export type LatLng = { lat: number; lng: number };

export function estimateRideshareFare(miles: number): number {
  return miles * RIDESHARE_PER_MILE + RIDESHARE_BASE_FARE;
}

export function estimateSavings(miles: number, paid: number): number {
  return Math.max(0, estimateRideshareFare(miles) - paid);
}

/** Straight-line miles between two points, scaled up to approximate driving distance. */
export function estimateDrivingMiles(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 3958.8; // Earth radius, miles
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * ROAD_FACTOR;
}

const num = (v: any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function pointFrom(obj: any): LatLng | null {
  if (!obj || typeof obj !== 'object') return null;
  const lat = num(obj.lat) ?? num(obj.latitude);
  const lng = num(obj.lng) ?? num(obj.longitude);
  return lat != null && lng != null ? { lat, lng } : null;
}

/** Trip distance in miles from a ride/posting/request record, using whatever it stores. */
export function tripMilesFromRecord(r: any): number | null {
  if (!r) return null;
  const stored = num(r.distanceMiles);
  if (stored != null && stored > 0) return stored;
  const pickup = (num(r.pickupLat) != null && num(r.pickupLng) != null ? { lat: r.pickupLat, lng: r.pickupLng } : null)
    ?? pointFrom(r.pickupCoords) ?? pointFrom(r.pickupCoordinates) ?? pointFrom(r.pickupLocation);
  const dropoff = (num(r.dropoffLat) != null && num(r.dropoffLng) != null ? { lat: r.dropoffLat, lng: r.dropoffLng } : null)
    ?? pointFrom(r.dropoffCoords) ?? pointFrom(r.dropoffCoordinates) ?? pointFrom(r.dropoffLocation);
  if (!pickup || !dropoff) return null;
  const miles = estimateDrivingMiles(pickup, dropoff);
  return miles > 0.1 ? miles : null;
}
