// "Confirm payment" for a request whose card hold couldn't be renewed automatically.
//
// Holds last about 7 days, so a request still waiting for a driver after 6 days gets a fresh
// hold on the same card (server services/holdRenewal.js). If the bank declines or wants the
// rider to approve it, paymentStatus becomes 'hold_failed', drivers can't accept the request,
// and this banner shows. Confirming runs the normal Stripe flow (3-D Secure included); the
// server then moves the request to the new hold. Renders nothing otherwise.
import React, { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { firebaseAuth, getApiBaseUrl } from '@/constants/services';
import { authedFetch } from '@/services/authedFetch';
import { listPaymentMethods } from '@/services/payments';
import { useStripe } from '@/components/platform/stripe';
import { useAppTheme } from '@/hooks/ThemeContext';
import { isHoldFailed } from '@/services/rideHolds';

async function post(path: string, body: object) {
  const res = await authedFetch(`${getApiBaseUrl()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || 'Something went wrong. Please try again.');
  return json;
}

export function ConfirmHoldBanner({ paymentIntentId, paymentStatus }: { paymentIntentId?: string | null; paymentStatus?: string | null }) {
  const { colors } = useAppTheme();
  const { confirmPayment } = useStripe();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (!paymentIntentId || done || !isHoldFailed({ paymentStatus })) return null;

  const confirmWith = async (paymentMethodId?: string) => {
    setBusy(true);
    try {
      const prep = await post('/api/payments/hold/prepare', { paymentIntentId, ...(paymentMethodId ? { paymentMethodId } : {}) });
      if (!prep.alreadyAuthorized) {
        const { error } = await confirmPayment(prep.clientSecret, {
          paymentMethodType: 'Card',
          paymentMethodData: { paymentMethodId: prep.paymentMethodId },
        });
        if (error) throw new Error(error.message || 'Your card was declined.');
      }
      await post('/api/payments/hold/sync', { paymentIntentId });
      setDone(true);
      Alert.alert('Payment confirmed', "You're all set. Drivers can see your request again. You're only charged once a driver confirms your ride.");
    } catch (e: any) {
      Alert.alert("Couldn't confirm payment", `${e?.message || 'Please try again.'}\n\nYou can try another card.`, [
        { text: 'Not now', style: 'cancel' },
        { text: 'Use another card', onPress: () => void pickCard() },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const pickCard = async () => {
    const uid = firebaseAuth.currentUser?.uid;
    if (!uid) return;
    try {
      const cards = await listPaymentMethods(uid);
      if (!cards.length) {
        Alert.alert('No saved cards', 'Add a card in Settings > Payment methods, then tap "Confirm payment" again.');
        return;
      }
      Alert.alert('Choose a card', undefined, [
        ...cards.slice(0, 4).map((c: any) => ({
          text: `${String(c.brand || c.card?.brand || 'Card').toUpperCase()} •••• ${c.last4 || c.card?.last4 || ''}`,
          onPress: () => void confirmWith(c.id),
        })),
        { text: 'Cancel', style: 'cancel' as const },
      ]);
    } catch (e: any) {
      Alert.alert("Couldn't load your cards", e?.message || 'Please try again.');
    }
  };

  return (
    <View style={[styles.banner, { backgroundColor: colors.bgCard, borderColor: colors.red }]}>
      <View style={styles.head}>
        <Ionicons name="card-outline" size={18} color={colors.red} />
        <Text style={[styles.title, { color: colors.textPrimary }]}>Confirm payment to keep your request open</Text>
      </View>
      <Text style={[styles.text, { color: colors.textSecondary }]}>
        We couldn&apos;t renew the hold on your card, so drivers can&apos;t accept this request right now. It&apos;s a hold, not a charge: you&apos;re only charged once a driver confirms your ride.
      </Text>
      <TouchableOpacity
        style={[styles.btn, { backgroundColor: colors.primary }]}
        onPress={() => void confirmWith()}
        disabled={busy}
        accessibilityRole="button"
      >
        {busy ? <ActivityIndicator color={colors.textInverse} /> : <Text style={[styles.btnText, { color: colors.textInverse }]}>Confirm payment</Text>}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { marginTop: 12, padding: 14, borderRadius: 16, borderWidth: 1, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '800', flexShrink: 1 },
  text: { fontSize: 13, lineHeight: 19 },
  btn: { minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  btnText: { fontSize: 14, fontWeight: '700' },
});
