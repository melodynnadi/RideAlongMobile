// Social media handles on a profile (Instagram, Snapchat, TikTok).
//
// Only the username is stored; the app builds the link itself, so a profile can't carry an
// arbitrary URL. Handles live in a `socials` map on the person's riders/{uid} and drivers/{uid}
// records (and users/{uid} for riders), which any signed-in RideAlong user can already read,
// so anyone who opens the profile sees them.

export type SocialPlatform = 'instagram' | 'snapchat' | 'tiktok';
export type SocialHandles = Partial<Record<SocialPlatform, string>>;

type PlatformInfo = {
  key: SocialPlatform;
  label: string;
  icon: 'logo-instagram' | 'logo-snapchat' | 'logo-tiktok';
  /** Allowed username characters/length, per each platform's own rules. */
  pattern: RegExp;
  rules: string;
  /** Host used to pull a username out of a pasted profile link. */
  linkPattern: RegExp;
  url: (handle: string) => string;
};

export const SOCIAL_PLATFORMS: PlatformInfo[] = [
  {
    key: 'instagram',
    label: 'Instagram',
    icon: 'logo-instagram',
    pattern: /^[A-Za-z0-9._]{1,30}$/,
    rules: 'Up to 30 letters, numbers, periods, or underscores.',
    linkPattern: /instagram\.com\/([^/?#\s]+)/i,
    url: (h) => `https://www.instagram.com/${h}/`,
  },
  {
    key: 'snapchat',
    label: 'Snapchat',
    icon: 'logo-snapchat',
    pattern: /^[A-Za-z][A-Za-z0-9._-]{2,14}$/,
    rules: '3–15 characters, starting with a letter.',
    linkPattern: /snapchat\.com\/add\/([^/?#\s]+)/i,
    url: (h) => `https://www.snapchat.com/add/${h}`,
  },
  {
    key: 'tiktok',
    label: 'TikTok',
    icon: 'logo-tiktok',
    pattern: /^[A-Za-z0-9._]{2,24}$/,
    rules: '2–24 letters, numbers, periods, or underscores.',
    linkPattern: /tiktok\.com\/@([^/?#\s]+)/i,
    url: (h) => `https://www.tiktok.com/@${h}`,
  },
];

export const platformInfo = (key: SocialPlatform) => SOCIAL_PLATFORMS.find((p) => p.key === key)!;

/** Turns what someone typed ("@name", "name", or a pasted profile link) into a bare username. */
export function normalizeHandle(platform: SocialPlatform, raw: string): string {
  let text = (raw || '').trim();
  const fromLink = text.match(platformInfo(platform).linkPattern);
  if (fromLink) text = decodeURIComponent(fromLink[1]);
  return text.replace(/^@+/, '').replace(/\/+$/, '').trim();
}

/** Error message for a handle, or null if it's empty or valid. */
export function handleError(platform: SocialPlatform, raw: string): string | null {
  const handle = normalizeHandle(platform, raw);
  if (!handle) return null;
  const info = platformInfo(platform);
  return info.pattern.test(handle) ? null : `That doesn't look like a valid ${info.label} username. ${info.rules}`;
}

/** First problem across all platforms, for blocking a save. */
export function firstSocialError(socials: SocialHandles): string | null {
  for (const p of SOCIAL_PLATFORMS) {
    const err = handleError(p.key, socials[p.key] || '');
    if (err) return err;
  }
  return null;
}

/** The map to store: every platform present, empty string when cleared. */
export function socialsForSave(socials: SocialHandles): Record<SocialPlatform, string> {
  const out = {} as Record<SocialPlatform, string>;
  for (const p of SOCIAL_PLATFORMS) {
    const handle = normalizeHandle(p.key, socials[p.key] || '');
    out[p.key] = handle && p.pattern.test(handle) ? handle : '';
  }
  return out;
}

/** Valid handles from a stored profile record (anything malformed is ignored). */
export function readSocials(...records: any[]): SocialHandles {
  const out: SocialHandles = {};
  for (const p of SOCIAL_PLATFORMS) {
    for (const record of records) {
      const value = record?.socials?.[p.key];
      if (typeof value !== 'string') continue;
      const handle = normalizeHandle(p.key, value);
      if (handle && p.pattern.test(handle)) { out[p.key] = handle; break; }
    }
  }
  return out;
}

export const hasSocials = (socials: SocialHandles) => SOCIAL_PLATFORMS.some((p) => !!socials[p.key]);
