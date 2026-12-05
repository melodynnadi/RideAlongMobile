// "Change pickup time" for a confirmed ride, for riders and drivers. One person suggests a
// time, the other accepts or declines (server: services/rideReschedule.js). Shown only
// before pickup; renders nothing otherwise. Listens to the ride so both sides update live.
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { doc, onSnapshot } from 'firebase/firestore';
import { firebaseAuth, firestore, getApiBaseUrl } from '@/constants/services';
import { authedFetch } from '@/services/authedFetch';
import { useAppTheme } from '@/hooks/ThemeContext';
import { DatePickerModal, TimePickerModal, formatDateLabel } from '@/components/DateTimePickerModals';
import { rideStartDate } from '@/utils/rideTime';

type Proposal = { byUid: string; byRole: 'rider' | 'driver'; date: string; time: string };
type RideState = { status: string; date?: string; time?: string; rescheduleRequest?: Proposal | null; driverName?: string; riderName?: string };

const PRE_START = new Set(['CONFIRMED', 'PENDING']);
const pad = (n: number) => String(n).padStart(2, '0');
const toDateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTimeStr = (d: Date) => {
  const h = d.getHours();
  return `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
};
const firstName = (name?: string, fallback = '') => (name ? name.split(' ')[0] : fallback);

async function call(path: string, body: object) {
  const res = await authedFetch(`${getApiBaseUrl()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || 'Something went wrong. Please try again.');
  return json;
}

export function RescheduleControls({ confirmedRideId, role }: { confirmedRideId?: string | null; role: 'rider' | 'driver' }) {
  const { colors } = useAppTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const uid = firebaseAuth.currentUser?.uid;
  const [ride, setRide] = useState<RideState | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [customDate, setCustomDate] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!confirmedRideId) return undefined;
    return onSnapshot(doc(firestore, 'confirmedRides', confirmedRideId), (snap) => {
      const d = snap.data() as any;
      setRide(d ? { status: String(d.status || '').toUpperCase(), date: d.date, time: d.time, rescheduleRequest: d.rescheduleRequest || null, driverName: d.driverName, riderName: d.riderName } : null);
    }, () => setRide(null));
  }, [confirmedRideId]);

  if (!confirmedRideId || !ride || !PRE_START.has(ride.status)) return null;

  const other = role === 'driver' ? firstName(ride.riderName, 'your rider') : firstName(ride.driverName, 'your driver');
  const start = rideStartDate(ride.date, ride.time);
  const pending = ride.rescheduleRequest;

  const suggest = (date: string, time: string) => {
    setSheetOpen(false);
    Alert.alert('Suggest a new pickup time?', `${formatDateLabel(date)} at ${time}. ${other.charAt(0).toUpperCase() + other.slice(1)} has to accept before it changes.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Suggest',
        onPress: async () => {
          setBusy(true);
          try {
            await call(`/api/rides/${encodeURIComponent(confirmedRideId)}/reschedule`, { date, time });
          } catch (e: any) {
            Alert.alert("Couldn't suggest that time", e?.message);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const respond = async (accept: boolean) => {
    setBusy(true);
    try {
      await call(`/api/rides/${encodeURIComponent(confirmedRideId)}/reschedule/respond`, { accept });
    } catch (e: any) {
      Alert.alert("Couldn't update the pickup time", e?.message);
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    setBusy(true);
    try {
      await call(`/api/rides/${encodeURIComponent(confirmedRideId)}/reschedule/withdraw`, {});
    } catch (e: any) {
      Alert.alert("Couldn't withdraw", e?.message);
    } finally {
      setBusy(false);
    }
  };

  // Quick choices, from the current pickup time.
  const presets: { label: string; at: Date }[] = start ? [
    { label: '30 minutes later', at: new Date(start.getTime() + 30 * 60000) },
    { label: '1 hour later', at: new Date(start.getTime() + 60 * 60000) },
    { label: '2 hours later', at: new Date(start.getTime() + 120 * 60000) },
    { label: 'Tomorrow, same time', at: new Date(start.getTime() + 24 * 3600000) },
  ] : [];

  if (pending && pending.byUid !== uid) {
    return (
      <View style={s.banner}>
        <View style={s.bannerHead}>
          <Ionicons name="time-outline" size={18} color={colors.primary} />
          <Text style={s.bannerTitle}>New pickup time suggested</Text>
        </View>
        <Text style={s.bannerText}>
          {other.charAt(0).toUpperCase() + other.slice(1)} wants to change pickup to {formatDateLabel(pending.date)} at {pending.time}.
        </Text>
        <View style={s.row}>
          <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={() => void respond(false)} disabled={busy} accessibilityRole="button">
            <Text style={[s.btnText, { color: colors.textPrimary }]}>Decline</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.btn, { backgroundColor: colors.primary }]} onPress={() => void respond(true)} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={colors.textInverse} /> : <Text style={[s.btnText, { color: colors.textInverse }]}>Accept new time</Text>}
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (pending) {
    return (
      <View style={s.banner}>
        <Text style={s.bannerText}>
          You suggested {formatDateLabel(pending.date)} at {pending.time}. Waiting for {other} to accept.
        </Text>
        <TouchableOpacity onPress={() => void withdraw()} disabled={busy} style={s.link} accessibilityRole="button">
          <Text style={s.linkText}>{busy ? 'Withdrawing…' : 'Withdraw suggestion'}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <>
      <TouchableOpacity onPress={() => setSheetOpen(true)} disabled={busy} style={s.link} accessibilityRole="button">
        <Ionicons name="time-outline" size={16} color={colors.primary} />
        <Text style={s.linkText}>{busy ? 'Sending…' : 'Change pickup time'}</Text>
      </TouchableOpacity>

      <Modal visible={sheetOpen} transparent animationType="slide" onRequestClose={() => setSheetOpen(false)}>
        <Pressable style={s.overlay} onPress={() => setSheetOpen(false)}>
          <Pressable style={s.sheet} onPress={() => undefined}>
            <Text style={s.sheetTitle}>Change pickup time</Text>
            <Text style={s.sheetSub}>
              {other.charAt(0).toUpperCase() + other.slice(1)} has to accept. Changing the time isn&apos;t a cancellation, so there&apos;s no fee.
            </Text>
            {presets.map((p) => (
              <TouchableOpacity key={p.label} style={s.option} onPress={() => suggest(toDateStr(p.at), toTimeStr(p.at))} accessibilityRole="button">
                <Text style={s.optionLabel}>{p.label}</Text>
                <Text style={s.optionValue}>{formatDateLabel(toDateStr(p.at))} · {toTimeStr(p.at)}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={s.option} onPress={() => { setSheetOpen(false); setDateOpen(true); }} accessibilityRole="button">
              <Text style={s.optionLabel}>Pick a date and time</Text>
              <Text style={s.optionValue}>Up to 7 days later</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      <DatePickerModal
        visible={dateOpen}
        selectedDate={ride.date}
        minDate={toDateStr(new Date())}
        title="New pickup date"
        onClose={() => setDateOpen(false)}
        onSelect={(d) => { setCustomDate(d); setDateOpen(false); setTimeOpen(true); }}
      />
      <TimePickerModal
        visible={timeOpen}
        selectedTime={ride.time}
        title="New pickup time"
        onClose={() => setTimeOpen(false)}
        onSelect={(t) => { setTimeOpen(false); suggest(customDate, t.split('–')[0].trim()); }}
      />
    </>
  );
}

function makeStyles(colors: any) {
  return StyleSheet.create({
    link: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, alignSelf: 'center' },
    linkText: { color: colors.primary, fontSize: 14, fontWeight: '700' },
    banner: { marginTop: 12, padding: 14, borderRadius: 16, backgroundColor: colors.primaryDim, gap: 8 },
    bannerHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    bannerTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: '800' },
    bannerText: { color: colors.textPrimary, fontSize: 14, lineHeight: 20 },
    row: { flexDirection: 'row', gap: 10, marginTop: 4 },
    btn: { flex: 1, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    btnGhost: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bgCard },
    btnText: { fontSize: 14, fontWeight: '700' },
    overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 36, gap: 10 },
    sheetTitle: { color: colors.textPrimary, fontSize: 20, fontWeight: '800' },
    sheetSub: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginBottom: 6 },
    option: { padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bgCard },
    optionLabel: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
    optionValue: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
  });
}
