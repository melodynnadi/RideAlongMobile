// Links people can share for a ride or a ride request.
//
// https://ridealongapp.com/open/... opens the matching screen in the app when it's installed
// (iOS Universal Links / Android App Links, see .well-known on the website and app/open/).
// Without the app, the website shows "Open in RideAlong" plus App Store / Google Play buttons.
import { Platform, Share } from 'react-native';

const SITE = 'https://ridealongapp.com';

/** A driver's posted ride, opened in rider mode (so the person can request a seat). */
export const rideShareUrl = (postingId: string) => `${SITE}/open/rider/ride/${encodeURIComponent(postingId)}`;

/** A rider's ride request, opened in driver mode (so a driver can send an offer). */
export const requestShareUrl = (requestId: string) => `${SITE}/open/driver/request/${encodeURIComponent(requestId)}`;

/**
 * Opens the share sheet with the text and a real link. iOS gets the link as its own item
 * (Messages shows a tappable preview); Android only sends text, so the link goes in the text.
 */
export async function shareWithLink(text: string, url: string) {
  const message = `${text}\n\n${url}`;
  await Share.share(Platform.OS === 'ios' ? { message: text, url } : { message }).catch(() => undefined);
}
