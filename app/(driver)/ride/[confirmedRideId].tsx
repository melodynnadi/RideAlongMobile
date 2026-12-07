// Driver: details of a confirmed ride (one rider, or every rider on a shared posting), with
// messaging, the way to the pickup, and cancelling. Opened from the ride card on driver home.
import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, Image, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet, Alert, StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, router } from 'expo-router';
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { Ionicons } from '@expo/vector-icons';
import { firestore, firebaseAuth } from '@/constants/services';
import { useAppTheme } from '@/hooks/ThemeContext';
import { useReturnNavigation } from '@/src/hooks/useReturnNavigation';
import { getOrCreateRideChat } from '@/src/services/chatAvailability';
import { cancelRide } from '@/src/services/rideActions';
import { hoursUntilRide } from '@/utils/rideTime';
import { formatMoney } from '@/services/offers';

type Seat = { id: string; data: any };
type RiderProfile = { name: string; avatarUrl: string | null; rating: number | null };

const PRE_START = new Set(['CONFIRMED', 'PENDING']);
const ACTIVE = new Set(['IN_PROGRESS', 'DRIVER_COMPLETED', 'RIDER_COMPLETED']);
const statusOf = (d: any) => String(d?.status || '').replace(/[-\s]/g, '_').toUpperCase();
const placeOf = (d: any, kind: 'pickup' | 'dropoff') => {
  const keys = kind === 'pickup' ? ['pickup', 'pickupAddress', 'pickupLocation', 'from'] : ['dropoff', 'dropoffAddress', 'dropoffLocation', 'to'];
  for (const k of keys) {
    const v = d?.[k];
    const t = typeof v === 'string' ? v : v?.address || v?.formattedAddress || v?.name;
    if (typeof t === 'string' && t.trim()) return t.trim();
  }
  return '';
};
function fmtDate(val: any): string {
  const m = typeof val === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(val.trim()) : null;
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : val?.toDate ? val.toDate() : val ? new Date(val) : null;
  if (!d || isNaN(d.getTime())) return val ? String(val) : '';
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export default function DriverRideDetailsScreen() {
  const { colors } = useAppTheme();
  const s = useMemo(() => StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    safe: { flex: 1 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
    header: { flexDirection: 'row', alignItems: 'center', paddingTop: 8, paddingBottom: 4, minHeight: 64 },
    backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.bgCard, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border },
    headerTitle: { color: colors.textPrimary, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.25, flex: 1, marginLeft: 12 },
    body: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 24, gap: 12 },
    card: { backgroundColor: colors.bgCard, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: colors.border },
    cardTitle: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1.2, marginBottom: 12, textTransform: 'uppercase' },
    pill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
    pillText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
    personRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
    avatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.bgSecondary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    personName: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
    meta: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
    msgBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primaryDim, alignItems: 'center', justifyContent: 'center' },
    routeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    dot: { width: 11, height: 11, borderRadius: 6, backgroundColor: colors.textPrimary, marginTop: 4 },
    routeDash: { width: 2, height: 16, marginLeft: 4, marginVertical: 4, backgroundColor: colors.border },
    routeText: { flex: 1, fontSize: 14, fontWeight: '600', lineHeight: 20, color: colors.textPrimary },
    infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    infoLabel: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
    infoValue: { fontSize: 14, color: colors.textSecondary, fontWeight: '500', maxWidth: '60%', textAlign: 'right' },
    footer: { paddingHorizontal: 16, paddingBottom: 28, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.bgCard, gap: 10 },
    btn: { borderRadius: 27, paddingVertical: 15, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
    btnText: { color: colors.textInverse, fontWeight: '700', fontSize: 16 },
    cancelBtn: { borderRadius: 27, paddingVertical: 14, alignItems: 'center', borderWidth: 1.5, borderColor: colors.red },
    cancelText: { color: colors.red, fontWeight: '700', fontSize: 15 },
    errorTitle: { fontSize: 20, fontWeight: '700', marginBottom: 8, color: colors.textPrimary },
    errorSub: { fontSize: 14, textAlign: 'center', lineHeight: 20, color: colors.textSecondary },
  }), [colors]);

  const params = useLocalSearchParams<{ confirmedRideId: string }>();
  const rideId = Array.isArray(params.confirmedRideId) ? params.confirmedRideId[0] : params.confirmedRideId;
  const { goBack } = useReturnNavigation('/(driver)');
  const uid = firebaseAuth.currentUser?.uid;

  const [ride, setRide] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [profiles, setProfiles] = useState<Record<string, RiderProfile>>({});
  const [cancelling, setCancelling] = useState(false);

  // The ride itself, live (so a cancel or the rider's actions show up right away).
  useEffect(() => {
    if (!rideId) return;
    return onSnapshot(doc(firestore, 'confirmedRides', rideId), (snap) => {
      setRide(snap.exists() ? { id: snap.id, ...snap.data() } : null);
      setLoading(false);
    }, () => setLoading(false));
  }, [rideId]);

  // Every seat on a shared posting; otherwise just this ride.
  const postingId: string | null = ride?.ridePostingId || null;
  useEffect(() => {
    if (!ride) return;
    if (!postingId || !uid) { setSeats([{ id: ride.id, data: ride }]); return; }
    return onSnapshot(
      query(collection(firestore, 'confirmedRides'), where('ridePostingId', '==', postingId), where('driverId', '==', uid)),
      (snap) => setSeats(snap.docs.map((d) => ({ id: d.id, data: d.data() })).filter((x) => statusOf(x.data) !== 'CANCELLED')),
      () => setSeats([{ id: ride.id, data: ride }]),
    );
  }, [ride?.id, postingId, uid]);

  // Rider profiles (photo, name, rating).
  useEffect(() => {
    const ids = seats.map((x) => x.data.riderId || x.data.userId).filter((id: string) => id && !profiles[id]);
    if (!ids.length) return;
    let cancelled = false;
    (async () => {
      const next: Record<string, RiderProfile> = {};
      await Promise.all(ids.map(async (id: string) => {
        try {
          const snap = await getDoc(doc(firestore, 'riders', id));
          const d: any = snap.exists() ? snap.data() : {};
          next[id] = {
            name: [d.firstName, d.lastName].filter(Boolean).join(' ') || d.fullName || d.displayName || '',
            avatarUrl: d.avatarUrl || d.photoURL || null,
            rating: typeof d.rating === 'number' ? d.rating : null,
          };
        } catch {}
      }));
      if (!cancelled) setProfiles((p) => ({ ...p, ...next }));
    })();
    return () => { cancelled = true; };
  }, [seats]);

  const status = statusOf(ride);
  const preStart = PRE_START.has(status);
  const active = ACTIVE.has(status);

  const openChat = async (seat: Seat) => {
    const riderId = seat.data.riderId || seat.data.userId;
    if (!uid || !riderId) return;
    try {
      const ridePostingRequestId = seat.data.ridePostingRequestId || null;
      const chatId = await getOrCreateRideChat({
        context: ridePostingRequestId ? 'booking-request' : 'confirmed-ride',
        rideId: seat.id, driverId: uid, riderId,
        ridePostingId: seat.data.ridePostingId || null, ridePostingRequestId,
      });
      router.push(`/(driver)/messages/${chatId}` as any);
    } catch {
      Alert.alert('Error', 'Could not open the chat. Please try again.');
    }
  };

  // The server refunds the rider(s) minus the card processing fee, tells them, records a
  // late-cancellation strike inside 48 hours, and on a shared ride cancels every seat.
  const confirmCancel = () => {
    if (!ride || cancelling) return;
    const hours = hoursUntilRide(ride.date, ride.time ?? ride.departureTime);
    const late = hours !== null && hours < 48;
    Alert.alert(
      'Cancel this ride?',
      late
        ? 'This ride is less than 48 hours away, so it counts as a late cancellation. Repeated late cancellations can lead to your account being suspended.'
        : undefined,
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Cancel ride', style: 'destructive',
          onPress: async () => {
            setCancelling(true);
            try {
              const ok = await cancelRide({ confirmedId: ride.id });
              if (ok) goBack();
            } finally {
              setCancelling(false);
            }
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <View style={s.root}><StatusBar barStyle={colors.statusBar} />
        <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
          <View style={s.center}><ActivityIndicator color={colors.primary} size="large" /></View>
        </SafeAreaView>
      </View>
    );
  }

  const header = (
    <View style={s.header}>
      <TouchableOpacity onPress={goBack} style={s.backBtn} accessibilityLabel="Back">
        <Ionicons name="chevron-back" size={22} color={colors.textPrimary} />
      </TouchableOpacity>
      <Text style={s.headerTitle}>Ride details</Text>
    </View>
  );

  if (!ride || (uid && ride.driverId && ride.driverId !== uid)) {
    return (
      <View style={s.root}><StatusBar barStyle={colors.statusBar} />
        <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
          <View style={{ paddingHorizontal: 16 }}>{header}</View>
          <View style={s.center}>
            <Text style={s.errorTitle}>Ride not found</Text>
            <Text style={s.errorSub}>This ride may have been cancelled or removed.</Text>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  const pill = status === 'CANCELLED' ? { label: 'CANCELLED', fg: colors.red, bg: colors.bgSecondary }
    : status === 'COMPLETED' ? { label: 'COMPLETED', fg: colors.textSecondary, bg: colors.bgSecondary }
    : active ? { label: 'IN PROGRESS', fg: colors.primary, bg: colors.primaryDim }
    : status === 'PENDING' ? { label: 'WAITING FOR PASSENGERS', fg: '#D97706', bg: 'rgba(245,158,11,0.12)' }
    : { label: 'CONFIRMED', fg: '#16A34A', bg: '#EDFAF3' };
  const fareOf = (d: any) => Number(d.contributionAmount ?? d.amount ?? d.price ?? 0) || 0;
  const total = seats.reduce((sum, x) => sum + fareOf(x.data), 0);

  return (
    <View style={s.root}>
      <StatusBar barStyle={colors.statusBar} />
      <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
        <ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false}>
          {header}

          <View style={[s.pill, { backgroundColor: pill.bg }]}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: pill.fg }} />
            <Text style={[s.pillText, { color: pill.fg }]}>{pill.label}</Text>
          </View>

          {/* Riders */}
          <View style={s.card}>
            <Text style={s.cardTitle}>{seats.length > 1 ? `Riders (${seats.length})` : 'Rider'}</Text>
            {seats.map((seat) => {
              const riderId = seat.data.riderId || seat.data.userId;
              const p = profiles[riderId];
              const name = p?.name || seat.data.riderName || 'Rider';
              return (
                <View key={seat.id} style={s.personRow}>
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}
                    activeOpacity={0.7}
                    onPress={() => riderId && router.push({ pathname: '/(driver)/rider/[id]', params: { id: riderId, returnTo: `/(driver)/ride/${rideId}` } } as any)}
                  >
                    <View style={s.avatar}>
                      {p?.avatarUrl
                        ? <Image source={{ uri: p.avatarUrl }} style={{ width: 46, height: 46 }} resizeMode="cover" />
                        : <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: '700' }}>{name.split(/\s+/).map((x: string) => x[0]).join('').slice(0, 2).toUpperCase()}</Text>}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.personName} numberOfLines={1}>{name}</Text>
                      <Text style={s.meta}>{p?.rating != null ? `★ ${p.rating.toFixed(2)}` : 'No ratings yet'}{seats.length > 1 ? ` · ${formatMoney(fareOf(seat.data))}` : ''}</Text>
                    </View>
                  </TouchableOpacity>
                  {(preStart || active) && (
                    <TouchableOpacity style={s.msgBtn} onPress={() => void openChat(seat)} accessibilityLabel={`Message ${name}`}>
                      <Ionicons name="chatbubble-outline" size={18} color={colors.primary} />
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
          </View>

          {/* Route */}
          <View style={s.card}>
            <Text style={s.cardTitle}>Route</Text>
            <View style={s.routeRow}>
              <View style={s.dot} />
              <Text style={s.routeText} numberOfLines={2}>{placeOf(ride, 'pickup') || 'Pickup'}</Text>
            </View>
            <View style={s.routeDash} />
            <View style={s.routeRow}>
              <Ionicons name="location" size={14} color={colors.red} />
              <Text style={s.routeText} numberOfLines={2}>{placeOf(ride, 'dropoff') || 'Dropoff'}</Text>
            </View>
          </View>

          {/* Trip details */}
          <View style={s.card}>
            <Text style={s.cardTitle}>Trip details</Text>
            <View style={s.infoRow}><Text style={s.infoLabel}>Date</Text><Text style={s.infoValue}>{fmtDate(ride.date) || '—'}</Text></View>
            <View style={s.infoRow}><Text style={s.infoLabel}>Pickup time</Text><Text style={s.infoValue}>{ride.time || ride.departureTime || '—'}</Text></View>
            <View style={s.infoRow}><Text style={s.infoLabel}>{seats.length > 1 ? 'Total fare' : 'Fare'}</Text><Text style={[s.infoValue, { color: colors.primary, fontWeight: '700' }]}>{formatMoney(total)}</Text></View>
            {ride.rescheduleRequest ? (
              <View style={s.infoRow}><Text style={s.infoLabel}>Time change</Text><Text style={s.infoValue}>Suggested: {ride.rescheduleRequest.date} at {ride.rescheduleRequest.time}</Text></View>
            ) : null}
          </View>
        </ScrollView>

        {(preStart || active) && (
          <View style={s.footer}>
            <TouchableOpacity
              style={[s.btn, { backgroundColor: colors.primary }]}
              onPress={() => router.push(`/(driver)/trip/${ride.id}` as any)}
              activeOpacity={0.85}
            >
              <Ionicons name="navigate" size={16} color={colors.textInverse} />
              <Text style={s.btnText}>{active ? 'Open trip' : 'Go to pickup'}</Text>
            </TouchableOpacity>
            {preStart && (
              <TouchableOpacity style={[s.cancelBtn, cancelling && { opacity: 0.6 }]} onPress={confirmCancel} disabled={cancelling} activeOpacity={0.8} accessibilityRole="button">
                {cancelling ? <ActivityIndicator color={colors.red} /> : <Text style={s.cancelText}>Cancel ride</Text>}
              </TouchableOpacity>
            )}
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}
