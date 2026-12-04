// First-time feature tips ("Spotlight" treatment from the In-App Tips design).
//
// The first time someone lands on a screen, the screen dims and each new feature is
// highlighted in turn with a short tip (Next / Skip tour). A tip counts as seen once
// it's been shown, so features that weren't on screen (e.g. the route card is hidden
// while a ride is active) get their tip on a later visit instead.
//
// Usage:
//   <FeatureTourProvider tourKey="rider-home" steps={RIDER_HOME_TIPS} scrollRef={ref}>…</FeatureTourProvider>
//   const ref = useTipTarget('route', { radius: 20 });  →  <View ref={ref} collapsable={false} …>
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import { useAppTheme } from '@/hooks/ThemeContext';
import { firebaseAuth } from '@/constants/services';

export type TourStep = {
  id: string;
  title: string;
  body: string;
  /** Bottom-bar tab: tighter highlight, and never scrolled into view. */
  tab?: boolean;
};

export const RIDER_HOME_TIPS: TourStep[] = [
  { id: 'route', title: 'Where to, road-tripper?', body: 'Drop in where you’re starting and where you’re headed, then tap Find a ride to see students driving your way.' },
  { id: 'request', tab: true, title: 'No ride? No problem.', body: 'Post a request here and drivers heading your way can send you an offer.' },
  { id: 'rides', tab: true, title: 'Browse open seats', body: 'Every ride students have posted lives here. Filter by date and price, then grab a seat.' },
  { id: 'inbox', tab: true, title: 'Slide into the DMs (politely)', body: 'Chat with your driver about pickup spots, bags, or snack stops.' },
];

export const DRIVER_HOME_TIPS: TourStep[] = [
  { id: 'post', title: 'Empty seats? Fill ’em.', body: 'Add your route and time, tap Post a ride, and riders going your way can request a seat.' },
  { id: 'requests', tab: true, title: 'Riders are asking', body: 'Students who need a ride show up here. Send an offer with your price.' },
  { id: 'earnings', title: 'Show me the money', body: 'Your rides, earnings, and payouts for the month — one tap away.' },
  { id: 'inbox', tab: true, title: 'Chat before you roll', body: 'Sort out pickup spots and timing with your riders here.' },
];

type Measurable = { measure: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void };
type Target = { node: Measurable; radius: number };
type Rect = { x: number; y: number; w: number; h: number; radius: number };

type Registry = { register: (id: string, target: Target | null) => void };
const TourContext = createContext<Registry | null>(null);

/** Marks a view as the target of a tip. A no-op on screens without a tour. */
export function useTipTarget(id: string, { radius = 12 }: { radius?: number } = {}) {
  const registry = useContext(TourContext);
  return useCallback((node: any) => {
    registry?.register(id, node && typeof node.measure === 'function' ? { node, radius } : null);
  }, [registry, id, radius]);
}

/** Wrapper form of useTipTarget, for markup rendered by the same component as the provider. */
export function TipTarget({ id, radius, children }: { id: string; radius?: number; children: React.ReactNode }) {
  const ref = useTipTarget(id, { radius });
  return <View ref={ref} collapsable={false}>{children}</View>;
}

const START_DELAY_MS = 900;
const TIP_WIDTH = 286;
const DIM_OPACITY = 0.62;
const storageKey = (tourKey: string) => `ridealong.tips.v1.${tourKey}.${firebaseAuth.currentUser?.uid || 'anon'}`;

async function loadSeen(tourKey: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(tourKey));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function markSeen(tourKey: string, ids: string[]) {
  try {
    const seen = new Set(await loadSeen(tourKey));
    ids.forEach((id) => seen.add(id));
    await AsyncStorage.setItem(storageKey(tourKey), JSON.stringify([...seen]));
  } catch {
    // Worst case the tip shows again next time.
  }
}

/** Clears seen tips so the tour plays again (e.g. a "Replay tips" setting). */
export async function resetFeatureTips(tourKey: string) {
  try { await AsyncStorage.removeItem(storageKey(tourKey)); } catch {}
}

// Screen position via measure()'s pageX/pageY: Android's measureInWindow leaves out the
// status bar, which put the highlight one status-bar height too high in the full-screen overlay.
function measureOnce(target: Target): Promise<Rect | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: Rect | null) => { if (!done) { done = true; resolve(r); } };
    try {
      target.node.measure((_x, _y, w, h, pageX, pageY) =>
        finish(w > 0 && h > 0 && pageX != null && pageY != null ? { x: pageX, y: pageY, w, h, radius: target.radius } : null));
    } catch {
      finish(null);
    }
    setTimeout(() => finish(null), 1500);
  });
}

async function measure(target: Target): Promise<Rect | null> {
  // The home screen is busy loading right after it opens; try again before giving up on a tip.
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await measureOnce(target);
    if (r) return r;
    await new Promise((res) => setTimeout(res, 400));
  }
  return null;
}

export function FeatureTourProvider({
  tourKey,
  steps,
  scrollRef,
  enabled = true,
  children,
}: {
  tourKey: string;
  steps: TourStep[];
  scrollRef?: React.RefObject<ScrollView | null>;
  /** False while the screen is still loading, so tips point at the real layout. */
  enabled?: boolean;
  children: React.ReactNode;
}) {
  const targets = useRef(new Map<string, Target>());
  const registry = useMemo<Registry>(() => ({
    register: (id, target) => { if (target) targets.current.set(id, target); else targets.current.delete(id); },
  }), []);

  const focused = useIsFocused();
  const { height: screenH } = useWindowDimensions();
  const [queue, setQueue] = useState<TourStep[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const scrollY = useRef(0);
  const startedRef = useRef(false);

  const current = queue[index];

  // Start once per mount: after the screen settles, queue the unseen tips whose feature is on screen.
  useEffect(() => {
    if (!enabled || !focused || startedRef.current) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const seen = new Set(await loadSeen(tourKey));
      const available = steps.filter((s) => !seen.has(s.id) && targets.current.has(s.id));      if (cancelled || available.length === 0) return;
      startedRef.current = true;
      // Tips scroll the page themselves; start from the top so the offset is known.
      scrollRef?.current?.scrollTo({ y: 0, animated: false });
      scrollY.current = 0;
      setIndex(0);
      setQueue(available);
    }, START_DELAY_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [enabled, focused, tourKey, steps, scrollRef]);

  // Measure (and if needed scroll to) the current step's feature.
  useEffect(() => {
    if (!current) { setRect(null); return; }
    let cancelled = false;
    (async () => {
      const target = targets.current.get(current.id);
      let r = target ? await measure(target) : null;
      if (r && !current.tab && scrollRef?.current) {
        const topLimit = 90;
        const bottomLimit = screenH - 260; // keep clear of the bottom bar and leave room for the tip
        if (r.y < topLimit || r.y + r.h > bottomLimit) {
          const delta = r.y - screenH * 0.3;
          scrollY.current = Math.max(0, scrollY.current + delta);
          scrollRef.current.scrollTo({ y: scrollY.current, animated: true });
          setRect(null);
          await new Promise((res) => setTimeout(res, 420));
          r = target ? await measure(target) : null;
        }
      }
      if (cancelled) return;
      if (r) setRect(r);
      else {
        // Feature disappeared (layout changed); move on without marking it seen.
        setIndex((i) => i + 1);
      }
    })();
    return () => { cancelled = true; };
  }, [current, scrollRef, screenH]);

  const finish = useCallback(() => {
    setQueue([]);
    setIndex(0);
    setRect(null);
  }, []);

  const next = useCallback(() => {
    if (!current) return;
    markSeen(tourKey, [current.id]);
    if (index + 1 >= queue.length) finish();
    else setIndex(index + 1);
  }, [current, index, queue.length, tourKey, finish]);

  const skip = useCallback(() => {
    markSeen(tourKey, queue.map((s) => s.id));
    finish();
  }, [queue, tourKey, finish]);

  useEffect(() => {
    if (index >= queue.length && queue.length > 0) finish();
  }, [index, queue.length, finish]);

  const visible = focused && !!current && !!rect;

  return (
    <TourContext.Provider value={registry}>
      {children}
      {visible ? (
        <Spotlight
          step={current}
          rect={rect}
          isLast={index === queue.length - 1}
          onNext={next}
          onSkip={skip}
          onDismiss={finish}
        />
      ) : null}
    </TourContext.Provider>
  );
}

function Spotlight({ step, rect, isLast, onNext, onSkip, onDismiss }: { step: TourStep; rect: Rect; isLast: boolean; onNext: () => void; onSkip: () => void; onDismiss: () => void }) {
  const { colors, isDark } = useAppTheme();
  const { width: W, height: H } = useWindowDimensions();
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [step.id, fade]);

  // Spotlight hole: one view with a huge border in the dim color, so the hole keeps rounded corners.
  const pad = step.tab ? 2 : 6;
  const spot = { left: rect.x - pad, top: rect.y - pad, width: rect.w + pad * 2, height: rect.h + pad * 2 };
  const radius = Math.min(rect.radius + pad, spot.width / 2, spot.height / 2);
  const big = Math.max(W, H) * 2;
  const dim = isDark ? `rgba(0,0,0,${DIM_OPACITY})` : `rgba(21,35,58,${DIM_OPACITY})`;

  // Tip card: below the feature when it's in the top half, above it otherwise.
  const tw = Math.min(TIP_WIDTH, W - 28);
  const cx = rect.x + rect.w / 2;
  const below = rect.y + rect.h / 2 < H / 2;
  const left = clamp(cx - tw / 2, 14, W - 14 - tw);
  const arrowLeft = clamp(cx - left - 7, 20, tw - 34);
  const cardBg = isDark ? colors.bgElevated : colors.bgCard;
  const cardBorder = isDark ? 'rgba(255,255,255,0.12)' : colors.border;

  return (
    // Android back (or the system closing the dialog) hides the tour without marking tips seen,
    // so they come back next time; only Next / Skip tour record them.
    <Modal transparent visible animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onDismiss}>
      {/* Swallows taps so the tour is stepped through with its own buttons. */}
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: spot.left - big,
            top: spot.top - big,
            width: spot.width + big * 2,
            height: spot.height + big * 2,
            borderWidth: big,
            borderColor: dim,
            borderRadius: radius + big,
          }}
        />
        <Animated.View
          style={[
            styles.card,
            {
              width: tw,
              left,
              backgroundColor: cardBg,
              borderColor: cardBorder,
              opacity: fade,
              transform: [{ translateY: fade.interpolate({ inputRange: [0, 1], outputRange: [below ? -6 : 6, 0] }) }],
            },
            below ? { top: spot.top + spot.height + 14 } : { bottom: H - spot.top + 14 },
          ]}
        >
          <View
            style={[
              styles.arrow,
              { left: arrowLeft, backgroundColor: cardBg, borderColor: cardBorder },
              below ? { top: -7, transform: [{ rotate: '45deg' }] } : { bottom: -7, transform: [{ rotate: '225deg' }] },
            ]}
          />
          <Text style={[styles.title, { color: colors.textPrimary }]} accessibilityRole="header">{step.title}</Text>
          <Text style={[styles.body, { color: colors.textPrimary }]}>{step.body}</Text>
          <View style={styles.actions}>
            {!isLast ? (
              <Pressable onPress={onSkip} style={styles.skip} accessibilityRole="button" accessibilityLabel="Skip tour" hitSlop={8}>
                <Text style={[styles.skipText, { color: colors.textSecondary }]}>Skip tour</Text>
              </Pressable>
            ) : <View />}
            <TouchableOpacity
              onPress={onNext}
              activeOpacity={0.85}
              style={[styles.cta, { backgroundColor: colors.primary }]}
              accessibilityRole="button"
              accessibilityLabel={isLast ? 'Got it' : 'Next tip'}
            >
              <Text style={[styles.ctaText, { color: colors.textInverse }]}>{isLast ? 'Got it' : 'Next'}</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    borderWidth: 1,
    borderRadius: 18,
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: 14,
    gap: 6,
    ...Platform.select({
      ios: { shadowColor: '#15233A', shadowOffset: { width: 0, height: 14 }, shadowOpacity: 0.18, shadowRadius: 30 },
      android: { elevation: 12 },
      default: {},
    }),
  },
  arrow: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderLeftWidth: 1,
    borderTopWidth: 1,
    borderRadius: 3,
  },
  title: { fontSize: 16, lineHeight: 21, fontWeight: '800', letterSpacing: -0.2 },
  body: { fontSize: 13.5, lineHeight: 19, fontWeight: '500' },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  skip: { minHeight: 44, justifyContent: 'center' },
  skipText: { fontSize: 13, fontWeight: '600' },
  cta: { height: 40, paddingHorizontal: 18, borderRadius: 20, justifyContent: 'center' },
  ctaText: { fontSize: 14, fontWeight: '700' },
});
