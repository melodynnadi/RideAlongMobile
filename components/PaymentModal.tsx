import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Modal, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Alert, Platform, TextInput } from 'react-native';
import { KeyboardAvoidingView } from '@/components/ui/KeyboardAvoidingView';
import { Check, CreditCard, Plus, ShieldCheck, Smartphone, Tag, X } from 'lucide-react-native';
import { Ionicons } from '@expo/vector-icons';
import { firebaseAuth, firestore, getApiBaseUrl } from '@/constants/services';
import { computeTotals } from '@/utils/fees';
import { doc, getDoc, updateDoc, collection, query, where, getDocs, addDoc, Timestamp } from 'firebase/firestore';
import { useStripe, isPlatformPaySupported, PlatformPay } from '@/components/platform/stripe';
import { listPaymentMethods } from '@/services/payments';
import { authedFetch } from '@/services/authedFetch';
import { HOLD_EXPLAINER, HoldTiming, deferredHoldText } from '@/services/rideHolds';
import { promotionService } from '@/services/promotions';
import {
  CheckoutBooking, CheckoutPricing, CheckoutQuote, PromoSelection,
  PromoCheckoutUnavailableError, loadOffersForRider, newCheckoutId, quoteCheckout,
} from '@/services/promoCheckout';
import { Promotion } from '@/types';
import { useAppTheme } from '@/hooks/ThemeContext';
import { AndroidBottomSpacer } from '@/components/ui/AndroidBottomInset';
import { AddCardModal } from '@/components/AddCardModal';

export type PaymentModalProps = {
  visible: boolean;
  onClose: () => void;
  rideId: string;
  driverId: string | null;
  baseFare: number;
  /**
   * What is being booked. When set, the server prices the booking from its
   * own records and the rider can apply one promotion. Without it the modal
   * keeps the legacy client-priced flow.
   */
  booking?: CheckoutBooking;
  /** `pricing` is the server's breakdown of what was actually authorized (null on the legacy flow). */
  onPaymentSuccess?: (paymentIntentId: string, pricing?: CheckoutPricing | null, hold?: HoldTiming) => Promise<void>;
  /** Button text before the total, e.g. "Send price offer". Defaults to "Confirm and request ride". */
  confirmLabel?: string;
  /** Booking a posting at a different price than listed: the listed price, saved on the request. */
  postedPrice?: number | null;
  /**
   * Skip the "already requested this ride" check. Only for re-confirming payment on a
   * booking the rider already has.
   */
  skipDuplicateCheck?: boolean;
};

export function PaymentModal({ visible, onClose, rideId, driverId, baseFare, booking, onPaymentSuccess, confirmLabel, postedPrice, skipDuplicateCheck }: PaymentModalProps) {
  const { colors } = useAppTheme();
  const riderId = firebaseAuth.currentUser?.uid ?? null;
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<'card' | 'apple' | null>(null);
  const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState<string | null>(null);
  const [savedCards, setSavedCards] = useState<{ id: string; brand: string; last4: string; isDefault?: boolean }[]>([]);
  const [appleSupported, setAppleSupported] = useState(false);
  const [pendingIntentId, setPendingIntentId] = useState<string | null>(null);
  const [showAddCard, setShowAddCard] = useState(false);
  const { confirmPayment, confirmPlatformPayPayment } = useStripe();
  const loadKeyRef = useRef<string | null>(null);

  // Server pricing + promotions (only when a booking is provided)
  const [quote, setQuote] = useState<CheckoutQuote | null>(null);
  const [quoteUnavailable, setQuoteUnavailable] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [promoInput, setPromoInput] = useState('');
  const [promoSelection, setPromoSelection] = useState<PromoSelection | null>(null);
  const [promoMessage, setPromoMessage] = useState<string | null>(null);
  const [savedOffers, setSavedOffers] = useState<Promotion[]>([]);

  const styles = useMemo(() => StyleSheet.create({
    modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.48)', justifyContent: 'flex-end' },
    modalContent: {
      backgroundColor: colors.bg,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      maxHeight: '92%',
      overflow: 'hidden',
    },
    sheetHandle: { width: 38, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: 'center', marginTop: 10 },
    modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 16 },
    headerIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.primaryDim, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
    headerCopy: { flex: 1 },
    modalTitle: { color: colors.textPrimary, fontSize: 24, lineHeight: 30, fontWeight: '700' },
    modalSubtitle: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '500', marginTop: 2 },
    closeButton: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bgCard, alignItems: 'center', justifyContent: 'center' },
    modalBody: { flexGrow: 0 },
    modalBodyContent: { paddingHorizontal: 20, paddingBottom: 12, gap: 14 },
    totalHero: { backgroundColor: colors.textPrimary, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 18 },
    totalEyebrow: { color: colors.textSecondary, fontSize: 11, lineHeight: 15, fontWeight: '700', letterSpacing: 1.1 },
    totalHeroValue: { color: colors.textInverse, fontSize: 32, lineHeight: 39, fontWeight: '700', marginTop: 2 },
    totalHeroCaption: { color: colors.textSecondary, fontSize: 12, lineHeight: 17, fontWeight: '500', marginTop: 4 },
    section: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: 18, padding: 16 },
    sectionTitle: { color: colors.textPrimary, fontSize: 16, lineHeight: 22, fontWeight: '700', marginBottom: 9 },
    rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 },
    lineLabel: { color: colors.textSecondary, fontSize: 13, fontWeight: '500' },
    lineValue: { color: colors.textPrimary, fontSize: 13, fontWeight: '600' },
    totalRow: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginTop: 7, paddingTop: 10 },
    totalLabel: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
    totalValue: { color: colors.textPrimary, fontSize: 17, fontWeight: '700' },
    methodRow: { minHeight: 62, borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', marginTop: 8 },
    methodRowSelected: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
    methodRowUnavailable: { opacity: 0.55 },
    methodIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.bgSecondary, alignItems: 'center', justifyContent: 'center' },
    methodCopy: { flex: 1, marginLeft: 11 },
    methodLabel: { color: colors.textPrimary, fontSize: 14, fontWeight: '700', textTransform: 'capitalize' },
    methodMeta: { color: colors.textSecondary, fontSize: 11, lineHeight: 16, fontWeight: '500', marginTop: 1 },
    selection: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    selectionActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    savedCardList: { marginTop: 8, gap: 7 },
    cardRow: { minHeight: 58, borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.bgCard },
    cardRowSelected: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
    cardBrand: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.primaryDim, alignItems: 'center', justifyContent: 'center' },
    cardCopy: { flex: 1, marginLeft: 10 },
    cardText: { color: colors.textPrimary, fontSize: 13, fontWeight: '700', textTransform: 'capitalize' },
    cardMeta: { color: colors.textSecondary, fontSize: 11, fontWeight: '500', marginTop: 2 },
    addCardHint: { color: colors.textSecondary, fontSize: 12, lineHeight: 18, fontWeight: '500', paddingVertical: 10 },
    addCardRow: { minHeight: 52, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primary, borderRadius: 14, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', gap: 10 },
    addCardIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.primaryDim, alignItems: 'center', justifyContent: 'center' },
    addCardRowText: { color: colors.primary, fontSize: 13, fontWeight: '700' },
    securityNote: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 14 },
    securityText: { color: colors.green, fontSize: 12, fontWeight: '600' },
    discountValue: { color: colors.green, fontSize: 13, fontWeight: '700' },
    promoCaption: { color: colors.textSecondary, fontSize: 12, lineHeight: 17, fontWeight: '500', marginBottom: 10 },
    promoInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    promoInput: { flex: 1, minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, color: colors.textPrimary, fontSize: 14, fontWeight: '600', backgroundColor: colors.bg },
    promoApplyBtn: { minHeight: 44, borderRadius: 12, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
    promoApplyText: { color: colors.textInverse, fontSize: 13, fontWeight: '700' },
    promoChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 10 },
    promoChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 7, backgroundColor: colors.bg },
    promoChipText: { color: colors.textPrimary, fontSize: 12, fontWeight: '600' },
    promoApplied: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: colors.green, backgroundColor: colors.greenDim, borderRadius: 12, padding: 11 },
    promoAppliedText: { flex: 1, color: colors.textPrimary, fontSize: 13, fontWeight: '700' },
    promoAppliedMeta: { color: colors.textSecondary, fontSize: 11, fontWeight: '500', marginTop: 1 },
    promoRemove: { color: colors.primary, fontSize: 13, fontWeight: '700' },
    promoMessage: { color: colors.red, fontSize: 12, lineHeight: 17, fontWeight: '600', marginTop: 8 },
    errorBanner: { backgroundColor: colors.redDim, borderWidth: 1, borderColor: colors.redBorder, borderRadius: 14, padding: 12 },
    errorBannerText: { color: colors.red, fontSize: 12, lineHeight: 18, fontWeight: '600' },
    formActions: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: Platform.OS === 'ios' ? 30 : 20, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.bg },
    confirmBtn: { minHeight: 54, borderRadius: 27, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
    confirmBtnDisabled: { opacity: 0.5 },
    confirmBtnText: { color: colors.textInverse, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  }), [colors]);

  // Check if Apple Pay is supported
  useEffect(() => {
    if (Platform.OS === 'ios' && visible) {
      isPlatformPaySupported().then((supported) => {
        setAppleSupported(supported);
      }).catch(() => setAppleSupported(false));
    } else {
      setAppleSupported(false);
    }
  }, [visible]);

  // What the rider sees and pays. With a booking, the server's quote is the
  // source of truth; local math is only the legacy path and a fallback while
  // the quote loads or when the server doesn't support quotes yet.
  const localTotals = useMemo(() => computeTotals(baseFare), [baseFare]);
  const usePricedCheckout = !!booking && !quoteUnavailable;
  const serverPricing = usePricedCheckout && quote ? quote.pricing : null;
  const totals = serverPricing
    ? {
        rideFee: serverPricing.baseFare,
        platformFee: serverPricing.platformFee,
        discount: serverPricing.discount,
        stripeFee: serverPricing.processingFee,
        total: serverPricing.total,
        totalInCents: serverPricing.totalCents,
      }
    : { rideFee: localTotals.rideFee, platformFee: localTotals.platformFee, discount: 0, stripeFee: localTotals.stripeFee, total: localTotals.total, totalInCents: localTotals.totalInCents };
  // Scope of the applied discount, from the server's own price breakdown.
  const discountIsRide = (serverPricing?.discountAppliesTo ?? quote?.promotion?.appliesTo) === 'ride';
  // Account-bound referral rewards come through checkout as promotion "referral:<id>".
  const discountIsReferral = (quote?.promotion?.id || '').startsWith('referral:');
  const bookingKey = booking ? JSON.stringify(booking) : null;

  // Load the server quote and the available checkout offers each time the modal opens.
  useEffect(() => {
    setQuote(null);
    setPromoSelection(null);
    setPromoInput('');
    setPromoMessage(null);
    setQuoteUnavailable(false);
    setSavedOffers([]);
    if (!visible || !booking) return;
    let cancelled = false;
    setQuoting(true);
    quoteCheckout(booking)
      .then((q) => { if (!cancelled) setQuote(q); })
      .catch((err) => {
        if (cancelled) return;
        // Only a server without priced checkout falls back to local pricing.
        // Any other failure (ride no longer available, offline…) blocks
        // confirmation instead of charging a price the server didn't approve.
        if (err instanceof PromoCheckoutUnavailableError) setQuoteUnavailable(true);
        else setPromoMessage(err?.message ? `${err.message}. Close and try again.` : 'Couldn’t load the price for this ride. Close and try again.');
      })
      .finally(() => { if (!cancelled) setQuoting(false); });
    // Offers this rider can still use (code-only and used-up ones are left
    // out). The server re-checks eligibility when one is applied.
    loadOffersForRider()
      .then((offers) => { if (!cancelled) setSavedOffers(offers); })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, bookingKey, riderId]);

  const applyPromo = async (selection: PromoSelection) => {
    if (!booking || quoting) return;
    setQuoting(true);
    setPromoMessage(null);
    try {
      const q = await quoteCheckout(booking, selection);
      setQuote(q);
      if (q.promotionError) {
        setPromoSelection(null);
        setPromoMessage(q.promotionError.message);
      } else {
        setPromoSelection(selection);
      }
    } catch (err: any) {
      setPromoMessage(err?.message || 'Could not apply this promo.');
    } finally {
      setQuoting(false);
    }
  };

  const removePromo = async () => {
    setPromoSelection(null);
    setPromoInput('');
    setPromoMessage(null);
    if (!booking) return;
    try { setQuote(await quoteCheckout(booking)); } catch {}
  };

  const baseUrl = getApiBaseUrl();
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const log = (..._args: any[]) => {};

  useEffect(() => {
    let cancelled = false;
    async function loadPaymentUI() {
      if (!visible) {
        loadKeyRef.current = null;
        return;
      }
      setErrorMsg(null);
      if (!riderId) {
        Alert.alert('Sign in required', 'You need to be signed in to request a ride.');
        onClose();
        return;
      }
      // Debounce repeated fetches while modal is open; only fetch when riderId or
      // visibility changes (fresh open), not on unrelated parent re-renders.
      const key = `open:${visible}|rider:${riderId}`;
      if (loadKeyRef.current === key) {
        return;
      }
      loadKeyRef.current = key;
      try {
        setCreating(true);
        const userRef = doc(firestore, 'riders', riderId);
        const applyCards = (cards: { id: string; brand: string; last4: string; isDefault?: boolean }[]) => {
          if (cancelled) return;
          setSavedCards(cards);
          const def = cards.find((x) => x.isDefault) || cards[0];
          if (def) {
            setSelectedMethod('card');
            setSelectedPaymentMethodId(def.id);
          } else {
            setSelectedMethod(null);
            setSelectedPaymentMethodId(null);
          }
        };

        const normalizeCards = (arr: any[]) =>
          arr.map((m) => ({
            id: String(m.id),
            brand: String(m.brand || m.type || 'card'),
            last4: String(m.last4 || m.lastFour || '0000'),
            isDefault: Boolean(m.isDefault || m.default || m.is_default),
          }));

        try {
          // Use the same listPaymentMethods() service call the (working)
          // Payment Methods settings screen uses, instead of a separate
          // inline fetch — this modal was silently ending up with an empty
          // saved-cards list even though the account genuinely had a saved
          // card and the API endpoint itself returned it correctly when
          // queried directly, while the settings screen (using this same
          // service function) displayed it fine. Sharing the exact same
          // networking path eliminates whatever was diverging between them.
          log('Fetching payment methods', { riderId });
          const arr = await listPaymentMethods(riderId);
          const normalized = normalizeCards(arr);
          applyCards(normalized);
          try {
            const stored = normalized.map((m) => ({
              id: m.id,
              brand: m.brand,
              last4: m.last4,
              isDefault: m.isDefault,
            }));
            await updateDoc(userRef, { paymentMethods: stored });
          } catch {}
        } catch (err: any) {
          if (!cancelled) {
            const message = err?.message ? `Couldn't refresh payment methods: ${err.message}` : 'Unable to refresh payment methods.';
            setErrorMsg(message);
          }
          try {
            const snap = await getDoc(userRef);
            const arr = (snap.data()?.paymentMethods ?? []) as any[];
            const normalized = normalizeCards(arr);
            applyCards(normalized);
          } catch (fsErr: any) {
            if (!cancelled) {
              setSavedCards([]);
              setSelectedPaymentMethodId(null);
              if (appleSupported) {
                setSelectedMethod('apple');
              } else {
                setSelectedMethod(null);
              }
            }
          }
        }
      } finally {
        if (!cancelled) setCreating(false);
      }
    }
    loadPaymentUI();

    return () => {
      cancelled = true;
      setErrorMsg(null);
      setCreating(false);
      setConfirming(false);
    };
    // appleSupported is intentionally excluded: it flips async shortly after
    // mount (from the Apple Pay support check effect above), and including it
    // here tore down this effect mid-fetch, cancelling the in-flight
    // saved-cards request before it could apply its result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, riderId, baseUrl, onClose]);

  // Re-fetch saved cards after a new card is added, and select it as the default choice.
  const refetchSavedCards = async () => {
    if (!riderId) return;
    try {
      const arr = await listPaymentMethods(riderId);
      const normalized = arr.map((m) => ({
        id: String(m.id),
        brand: String(m.brand || 'card'),
        last4: String(m.last4 || '0000'),
        isDefault: Boolean(m.isDefault),
      }));
      setSavedCards(normalized);
      const def = normalized.find((x) => x.isDefault) || normalized[normalized.length - 1];
      if (def) {
        setSelectedMethod('card');
        setSelectedPaymentMethodId(def.id);
      }
    } catch {}
  };

  const handleCancel = async () => {
    try {
      // Best-effort cancel any created but unconfirmed intent
      if (pendingIntentId) {
        const url = `${baseUrl}/api/payments/cancel-intent`;
        log('Cancel intent', { url, pendingIntentId });
        await authedFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentIntentId: pendingIntentId }),
        }).catch(() => {});
      }
    } finally {
      setPendingIntentId(null);
      onClose();
    }
  };

  const handleConfirm = async () => {
    if (confirming) return;
    try {
      setErrorMsg(null);
      setConfirming(true);

      const authToken = await firebaseAuth.currentUser?.getIdToken().catch(() => null);
      const authHeaders: Record<string, string> = authToken
        ? { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` }
        : { 'Content-Type': 'application/json' };

      // Cancel any PI left over from a previous failed attempt before creating a new one
      if (pendingIntentId) {
        try {
          const cancelResp = await authedFetch(`${baseUrl}/api/payments/cancel-intent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paymentIntentId: pendingIntentId }),
          });
          if (cancelResp.ok) setPendingIntentId(null);
          else log('cancel-intent non-ok (keeping id for retry):', cancelResp.status);
        } catch (cancelErr) {
          log('cancel-intent failed (keeping id for retry):', cancelErr);
          // Do NOT clear pendingIntentId — keep it so we can retry cancellation later
        }
      }
      if (!selectedMethod) {
        Alert.alert('Select a method', 'Please select a payment method.');
        return;
      }
      if (!riderId) {
        Alert.alert('Sign in required', 'Please sign in to continue.');
        return;
      }
      if (driverId && riderId === driverId) {
        Alert.alert('Not allowed', 'You cannot request your own ride posting.');
        onClose();
        return;
      }

      // Check for duplicate booking requests before proceeding (skipped when re-confirming
      // payment for a counter-offer on a request the rider already has).
      if (!skipDuplicateCheck) try {
        const rprCol = collection(firestore, 'ridePostingRequests');
        const dupQuery = query(
          rprCol,
          where('ridePostingId', '==', rideId),
          where('riderId', '==', riderId)
        );
        const dupSnap = await getDocs(dupQuery);
        const hasPendingOrAccepted = dupSnap.docs.some(d => {
          const status = String(d.data()?.status || '').toLowerCase();
          return status === 'pending' || status === 'accepted';
        });

        if (hasPendingOrAccepted) {
          Alert.alert(
            'Already Requested',
            'You have already requested this ride. Please wait for the driver to respond.',
            [{ text: 'OK' }]
          );
          onClose();
          return;
        }
      } catch (dupErr) {
        log('Duplicate check failed:', dupErr);
        // Fail safe — don't proceed if we can't confirm no duplicate exists
        Alert.alert('Error', 'Could not verify your request status. Please try again.');
        return;
      }

      // 0) Ensure/refresh Stripe customer to get customerId
      const email = firebaseAuth.currentUser?.email || undefined;
      const name = firebaseAuth.currentUser?.displayName || undefined;
      const custUrl = `${baseUrl}/api/payments/refresh-customer`;
      log('Refresh customer', { custUrl, riderId });
      const custResp = await fetch(custUrl, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ userId: riderId, email, name }),
      });
      if (!custResp.ok) {
        const t = await custResp.text().catch(() => '');
        log('refresh-customer error', { status: custResp.status, body: t });

        // Parse error response for user-friendly message
        let userMessage = `Failed to refresh customer [${custResp.status}]`;
        try {
          const errorData = JSON.parse(t);
          if (errorData.message) {
            userMessage = errorData.message;
          } else if (errorData.error) {
            userMessage = errorData.error;
          }
        } catch {
          if (t) userMessage = t;
        }

        throw new Error(userMessage);
      }
      const { customerId } = await custResp.json();

      // 1) Create PaymentIntent on server (manual capture) and attach customer
      const createUrl = `${baseUrl}/api/payments/create-intent`;
      log('Create intent', { createUrl, riderId, driverId, totals, baseFare, customerId, paymentMethodId: selectedPaymentMethodId });
      // Priced checkout: the server prices `booking` itself and ignores the
      // client amounts below (they're kept for servers without priced checkout).
      // A fresh checkoutId per attempt keeps server-side retries idempotent.
      const createResp = await fetch(createUrl, {
        method: 'POST',
        headers: usePricedCheckout ? authHeaders : { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          totalInCents: totals.totalInCents,
          currency: 'usd',
          rideId,
          riderId,
          driverId,
          baseFare,
          platformFee: totals.platformFee,
          customerId,
          paymentMethodId: selectedPaymentMethodId, // Add the selected payment method ID
          ...(usePricedCheckout && { booking, checkoutId: newCheckoutId(), ...(promoSelection || {}) }),
          // Saved card: the server may wait to hold it until 72h before the ride (Apple Pay can't wait).
          ...(usePricedCheckout && selectedMethod === 'card' && { deferHold: true }),
        }),
      });
      if (!createResp.ok) {
        const t = await createResp.text().catch(() => '');
        log('create-intent error', { status: createResp.status, body: t });

        // Parse error response from backend
        let errorData: any = {};
        let userMessage = `Failed to create PaymentIntent [${createResp.status}]`;

        try {
          errorData = JSON.parse(t);
          // Extract user-friendly message from backend response
          // Backend returns: { error: "Failed to create payment intent", message: "Your card has insufficient funds." }
          if (errorData.message) {
            userMessage = errorData.message;
          } else if (errorData.error) {
            userMessage = errorData.error;
          }
        } catch {
          // If parsing fails, use raw text if available
          if (t) userMessage = t;
        }

        // The promo stopped being valid between quote and payment (e.g. its
        // limit was just reached): drop it and show the undiscounted price.
        if (errorData?.reason && promoSelection) void removePromo();
        throw new Error(userMessage);
      }
      const { clientSecret, id, pricing: chargedPricing, holdDeferred, holdAt } = (await createResp.json()) as {
        clientSecret: string; id: string; stripeStatus?: string; pricing?: CheckoutPricing;
        holdDeferred?: boolean; holdAt?: string | null;
      };
      const holdTiming: HoldTiming = { holdDeferred: !!holdDeferred, holdAt: holdAt ?? null };
      setPendingIntentId(id);
      const charged: CheckoutPricing | null = usePricedCheckout ? chargedPricing ?? null : null;

      // Never authorize an amount the rider wasn't shown (e.g. the driver
      // changed the price after the quote). Void it and show the new total.
      if (charged && charged.totalCents !== totals.totalInCents) {
        await authedFetch(`${baseUrl}/api/payments/cancel-intent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentIntentId: id }),
        }).then(() => setPendingIntentId(null)).catch(() => {});
        if (booking) {
          try { setQuote(await quoteCheckout(booking, promoSelection)); } catch {}
        }
        throw new Error(`The price for this ride changed to $${charged.total.toFixed(2)}. Please review and confirm again.`);
      }
      const chargedTotal = charged ? charged.total : totals.total;
      const chargedPlatformFee = charged ? charged.platformFeeAfterDiscount : totals.platformFee;

      // 2) Confirm payment with Apple Pay or saved card. A deferred hold is not confirmed
      // now: the server confirms it 72h before the ride.
      if (holdDeferred) {
        log('Hold deferred until', holdAt);
      } else if (selectedMethod === 'apple') {
        // Apple Pay flow
        log('Confirming payment with Apple Pay');
        const { error } = await confirmPlatformPayPayment(clientSecret, {
          applePay: {
            cartItems: [
              {
                label: 'RideAlong Total',
                amount: chargedTotal.toFixed(2),
                paymentType: PlatformPay.PaymentType.Immediate,
              },
            ],
            merchantCountryCode: 'US',
            currencyCode: 'USD',
          },
        });
        if (error) {
          log('Apple Pay confirmation error', error);
          throw new Error(error.message || 'Apple Pay payment failed');
        }
      } else if (selectedMethod === 'card') {
        if (!selectedPaymentMethodId) {
          Alert.alert('No card selected', 'Please select a saved card or add one in Payment Methods.');
          return;
        }

        // Always confirm via the Stripe SDK so that 3DS / authentication challenges
        // are handled correctly. The backend pre-attaches the payment method but
        // intentionally does NOT auto-confirm, so this step is always required.
        const { error } = await confirmPayment(clientSecret, {
          paymentMethodType: 'Card',
          paymentMethodData: {
            paymentMethodId: selectedPaymentMethodId,
          },
        });
        if (error) throw new Error(error.message || 'Payment confirmation failed');
      } else {
        Alert.alert('Payment method not supported', 'Please select a payment method.');
        return;
      }

      // 3) Create ridePostingRequest document in Firestore directly (like web app)
      if (onPaymentSuccess) {
        // Custom flow - let caller handle the ride creation
        await onPaymentSuccess(id, charged, holdTiming);
      } else {
        // Direct Firestore creation (matching web app implementation)
        log('Creating ridePostingRequest document', { rideId, paymentIntentId: id });

        // Fetch the ride posting to get pickup, dropoff, and other details
        const ridePostingDoc = await getDoc(doc(firestore, 'ridePostings', rideId));
        const ridePostingData = ridePostingDoc.exists() ? ridePostingDoc.data() : {};

        // Get rider's profile information
        const userDoc = await getDoc(doc(firestore, 'riders', riderId));
        const userData = userDoc.exists() ? userDoc.data() : {};
        const riderName = userData.firstName && userData.lastName ?
          `${userData.firstName} ${userData.lastName}` :
          userData.name || firebaseAuth.currentUser?.displayName || 'RideAlong User';

        // Get driver information from ride posting
        const driverDoc = driverId ? await getDoc(doc(firestore, 'drivers', driverId)) : null;
        const driverData = driverDoc?.exists() ? driverDoc.data() : {};
        const driverName = driverData.firstName && driverData.lastName ?
          `${driverData.firstName} ${driverData.lastName}` :
          driverData.name || 'Driver';

        // Extract addresses from ride posting (same logic as available-rides page)
        const pickup = ridePostingData.pickupAddress || ridePostingData.pickup ||
                      ridePostingData.pickupLocation?.address || ridePostingData.origin ||
                      ridePostingData.from || 'Pickup Location';
        const dropoff = ridePostingData.dropoffAddress || ridePostingData.dropoff ||
                       ridePostingData.dropoffLocation?.address || ridePostingData.destination ||
                       ridePostingData.to || 'Dropoff Location';

        // Create the request document with all required fields
        const ridePostingRequestData = {
          ridePostingId: rideId,  // CRITICAL: Use ridePostingId, not rideId
          driverId: driverId || null,
          driverName: driverName,
          driverEmail: driverData.email || '',
          riderId: riderId,
          riderName: riderName,
          riderEmail: firebaseAuth.currentUser?.email || '',
          pickup: pickup,
          dropoff: dropoff,
          date: ridePostingData.date || '',
          time: ridePostingData.time || '',
          passengers: 1,
          contributionAmount: charged ? charged.baseFare : baseFare,
          // When the rider offered their own price, keep the listed one for the driver to compare.
          ...(postedPrice != null && Math.abs(postedPrice - (charged ? charged.baseFare : baseFare)) >= 0.01 ? { postedPrice } : {}),
          platformFee: chargedPlatformFee,
          paymentAmount: chargedTotal,
          ...(charged && charged.discountCents > 0 && {
            promoDiscount: charged.discount,
            platformFeeBeforeDiscount: charged.platformFee,
            promotionId: quote?.promotion?.id ?? null,
          }),
          paymentMethodId: selectedPaymentMethodId,
          paymentIntentId: id,
          paymentStatus: holdDeferred ? 'hold_scheduled' : 'authorized',
          distance: ridePostingData.distance || null,
          duration: ridePostingData.duration || null,
          vehicleInfo: ridePostingData.vehicleInfo || driverData.vehicleInfo || 'Vehicle',
          status: 'pending',
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now()
        };

        const rprCol = collection(firestore, 'ridePostingRequests');
        try {
          await addDoc(rprCol, ridePostingRequestData);
        } catch (firestoreErr: any) {
          Alert.alert(
            'Payment authorized — request not saved',
            `Your payment was authorized (ref: ${id}) but we could not save your ride request. Please contact support@ridealongapp.com with this reference so we can complete your booking.`,
            [{ text: 'OK' }]
          );
          throw firestoreErr;
        }


        Alert.alert(
          'Request Sent!',
          `Your ride request has been sent to the driver. ${HOLD_EXPLAINER}${holdDeferred ? `\n\n${deferredHoldText(holdTiming)}` : ''}`,
          [{ text: 'OK' }]
        );
      }
      setPendingIntentId(null);
      onClose();
      // Success alert removed - handled by the calling component (book.tsx) or shown above
    } catch (err: any) {
      setErrorMsg(err?.message || 'Payment failed');
    } finally {
      setConfirming(false);
    }
  };

  // Wait for the server quote so the rider confirms the amount that will be charged.
  const quotePending = usePricedCheckout && (quoting || !quote);
  const canConfirm = !quotePending && (selectedMethod === 'apple' || (selectedMethod === 'card' && !!selectedPaymentMethodId));

  return (
    <>
    <Modal animationType="slide" transparent visible={visible && !showAddCard} onRequestClose={handleCancel}>
      {/* Android doesn't resize edge-to-edge dialogs for the keyboard (promo code field). */}
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'android' ? 'height' : undefined}>
        <View style={styles.modalContent}>
          <View style={styles.sheetHandle} />
          <View style={styles.modalHeader}>
            <View style={styles.headerIcon}>
              <Ionicons name="card-outline" size={18} color={colors.primary} />
            </View>
            <View style={styles.headerCopy}>
              <Text style={styles.modalTitle}>Confirm payment</Text>
              <Text style={styles.modalSubtitle}>Review your fare and payment method</Text>
            </View>
            <TouchableOpacity onPress={handleCancel} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Close payment">
              <X size={20} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.modalBody} contentContainerStyle={styles.modalBodyContent} showsVerticalScrollIndicator={false}>
            {errorMsg ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{errorMsg}</Text>
              </View>
            ) : null}

            <View style={styles.totalHero}>
              <Text style={styles.totalEyebrow}>RIDE TOTAL</Text>
              <Text style={styles.totalHeroValue}>${totals.total.toFixed(2)}</Text>
              <Text style={styles.totalHeroCaption}>A hold on your card, not a charge. You're only charged once the ride is complete.</Text>
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Fare details</Text>
              <View style={styles.rowBetween}>
                <Text style={styles.lineLabel}>Ride fee</Text>
                <Text style={styles.lineValue}>${totals.rideFee.toFixed(2)}</Text>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.lineLabel}>RideAlong platform fee</Text>
                <Text style={styles.lineValue}>${totals.platformFee.toFixed(2)}</Text>
              </View>
              {totals.discount > 0 ? (
                <View style={styles.rowBetween}>
                  <Text style={styles.lineLabel}>{discountIsReferral ? 'Referral reward' : discountIsRide ? 'Promo (ride)' : 'Promo (RideAlong fee)'}</Text>
                  <Text style={styles.discountValue}>−${totals.discount.toFixed(2)}</Text>
                </View>
              ) : null}
              <View style={styles.rowBetween}>
                <Text style={styles.lineLabel}>Processing fee</Text>
                <Text style={styles.lineValue}>${totals.stripeFee.toFixed(2)}</Text>
              </View>
              <View style={[styles.rowBetween, styles.totalRow]}>
                <Text style={styles.totalLabel}>Total</Text>
                <Text style={styles.totalValue}>${totals.total.toFixed(2)}</Text>
              </View>
            </View>

            {usePricedCheckout ? (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Promo</Text>
                <Text style={styles.promoCaption}>
                  Your driver always gets their full fare. One promo per ride.
                </Text>
                {promoSelection && quote?.promotion ? (
                  <View style={styles.promoApplied}>
                    <Check size={16} color={colors.green} strokeWidth={3} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.promoAppliedText}>{quote.promotion.title}</Text>
                      <Text style={styles.promoAppliedMeta}>
                        −${totals.discount.toFixed(2)} {discountIsRide ? 'off your ride' : 'off the RideAlong fee'}
                      </Text>
                    </View>
                    <TouchableOpacity onPress={() => void removePromo()} disabled={quoting || confirming} accessibilityRole="button" accessibilityLabel="Remove promo">
                      <Text style={styles.promoRemove}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <>
                    {savedOffers.length ? (
                      <View style={styles.promoChips}>
                        {savedOffers.map((offer) => (
                          <TouchableOpacity
                            key={offer.id}
                            style={styles.promoChip}
                            onPress={() => void applyPromo({ promotionId: offer.id })}
                            disabled={quoting || confirming}
                            accessibilityRole="button"
                            accessibilityLabel={`Apply offer ${offer.title}`}
                          >
                            <Tag size={13} color={colors.primary} />
                            <Text style={styles.promoChipText}>{promotionService.getPromotionDisplayValue(offer)}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    ) : null}
                    <View style={styles.promoInputRow}>
                      <TextInput
                        style={styles.promoInput}
                        value={promoInput}
                        onChangeText={(v) => { setPromoInput(v); setPromoMessage(null); }}
                        placeholder="Promo code"
                        placeholderTextColor={colors.textSecondary}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        returnKeyType="done"
                        onSubmitEditing={() => { if (promoInput.trim()) void applyPromo({ promoCode: promoInput.trim() }); }}
                      />
                      <TouchableOpacity
                        style={[styles.promoApplyBtn, (!promoInput.trim() || quoting) && styles.confirmBtnDisabled]}
                        onPress={() => void applyPromo({ promoCode: promoInput.trim() })}
                        disabled={!promoInput.trim() || quoting || confirming}
                        accessibilityRole="button"
                      >
                        {quoting ? <ActivityIndicator color={colors.textInverse} size="small" /> : <Text style={styles.promoApplyText}>Apply</Text>}
                      </TouchableOpacity>
                    </View>
                  </>
                )}
                {promoMessage ? <Text style={styles.promoMessage}>{promoMessage}</Text> : null}
              </View>
            ) : null}

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Payment method</Text>
              {Platform.OS === 'ios' ? (
                <TouchableOpacity
                  style={[styles.methodRow, selectedMethod === 'apple' && styles.methodRowSelected, !appleSupported && styles.methodRowUnavailable]}
                  onPress={() => setSelectedMethod('apple')}
                  disabled={!appleSupported}
                >
                  <View style={styles.methodIcon}><Smartphone size={19} color={colors.textPrimary} /></View>
                  <View style={styles.methodCopy}>
                    <Text style={styles.methodLabel}>Apple Pay</Text>
                    <Text style={styles.methodMeta}>{appleSupported ? 'Pay with your Apple Wallet' : 'Unavailable on this device'}</Text>
                  </View>
                  <View style={[styles.selection, selectedMethod === 'apple' && styles.selectionActive]}>
                    {selectedMethod === 'apple' ? <Check size={13} color={colors.textInverse} strokeWidth={3} /> : null}
                  </View>
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity style={[styles.methodRow, selectedMethod === 'card' && styles.methodRowSelected]} onPress={() => setSelectedMethod('card')}>
                <View style={styles.methodIcon}><CreditCard size={19} color={colors.textPrimary} /></View>
                <View style={styles.methodCopy}>
                  <Text style={styles.methodLabel}>Saved card</Text>
                  <Text style={styles.methodMeta}>{savedCards.length ? 'Choose a card below' : 'No saved cards available'}</Text>
                </View>
                <View style={[styles.selection, selectedMethod === 'card' && styles.selectionActive]}>
                  {selectedMethod === 'card' ? <Check size={13} color={colors.textInverse} strokeWidth={3} /> : null}
                </View>
              </TouchableOpacity>

              {selectedMethod === 'card' ? (
                <View style={styles.savedCardList}>
                  {creating ? (
                    <ActivityIndicator color={colors.primary} />
                  ) : (
                    <>
                      {savedCards.map((card) => (
                        <TouchableOpacity
                          key={card.id}
                          style={[styles.cardRow, selectedPaymentMethodId === card.id && styles.cardRowSelected]}
                          onPress={() => { setSelectedMethod('card'); setSelectedPaymentMethodId(card.id); }}
                        >
                          <View style={styles.cardBrand}><CreditCard size={17} color={colors.primary} /></View>
                          <View style={styles.cardCopy}>
                            <Text style={styles.cardText}>{card.brand || 'Card'} ending in {card.last4}</Text>
                            <Text style={styles.cardMeta}>{card.isDefault ? 'Default payment method' : 'Saved payment method'}</Text>
                          </View>
                          <View style={[styles.selection, selectedPaymentMethodId === card.id && styles.selectionActive]}>
                            {selectedPaymentMethodId === card.id ? <Check size={13} color={colors.textInverse} strokeWidth={3} /> : null}
                          </View>
                        </TouchableOpacity>
                      ))}
                      {!savedCards.length ? (
                        <Text style={styles.addCardHint}>Add a card to pay for this ride.</Text>
                      ) : null}
                      <TouchableOpacity
                        style={styles.addCardRow}
                        onPress={() => setShowAddCard(true)}
                        accessibilityRole="button"
                        accessibilityLabel="Add new payment method"
                      >
                        <View style={styles.addCardIcon}><Plus size={17} color={colors.primary} /></View>
                        <Text style={styles.addCardRowText}>Add new card</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              ) : null}

              <View style={styles.securityNote}>
                <ShieldCheck size={17} color={colors.green} />
                <Text style={styles.securityText}>Secure payment powered by Stripe</Text>
              </View>
            </View>
          </ScrollView>

          <View style={styles.formActions}>
            <TouchableOpacity
              style={[styles.confirmBtn, (creating || confirming || !canConfirm) && styles.confirmBtnDisabled]}
              onPress={handleConfirm}
              disabled={creating || confirming || !canConfirm}
              activeOpacity={0.84}
            >
              {confirming ? (
                <ActivityIndicator color={colors.textInverse} />
              ) : (
                <Text style={styles.confirmBtnText}>{confirmLabel || 'Confirm and request ride'} - ${totals.total.toFixed(2)}</Text>
              )}
            </TouchableOpacity>
            <AndroidBottomSpacer />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
    <AddCardModal
      visible={showAddCard}
      onClose={() => setShowAddCard(false)}
      onSuccess={() => void refetchSavedCards()}
    />
    </>
  );
}
