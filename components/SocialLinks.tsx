import React from 'react';
import { Linking, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/hooks/ThemeContext';
import { singleLineInput } from '@/constants/inputStyles';
import { handleError, hasSocials, platformInfo, SOCIAL_PLATFORMS, type SocialHandles } from '@/services/socialLinks';

/** Instagram / Snapchat / TikTok username fields for the Account screens. */
export function SocialLinksEditor({ value, onChange }: { value: SocialHandles; onChange: (next: SocialHandles) => void }) {
  const { colors } = useAppTheme();
  return (
    <View style={{ gap: 12 }}>
      {SOCIAL_PLATFORMS.map((p) => {
        const error = handleError(p.key, value[p.key] || '');
        return (
          <View key={p.key}>
            <View style={[styles.inputRow, { borderColor: error ? colors.red : colors.border, backgroundColor: colors.bgCard }]}>
              <Ionicons name={p.icon} size={19} color={colors.textPrimary} />
              <Text style={[styles.at, { color: colors.textSecondary }]}>@</Text>
              <TextInput
                value={value[p.key] || ''}
                onChangeText={(text) => onChange({ ...value, [p.key]: text })}
                placeholder={`${p.label} username`}
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                spellCheck={false}
                maxLength={120}
                style={[styles.input, { color: colors.textPrimary }]}
                accessibilityLabel={`${p.label} username`}
              />
            </View>
            {error ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
          </View>
        );
      })}
      <Text style={[styles.note, { color: colors.textSecondary }]}>
        Optional. Anyone on RideAlong who opens your profile can see these.
      </Text>
    </View>
  );
}

/** Tappable handles on a profile page. Renders nothing when there are none. */
export function SocialLinksRow({ socials }: { socials: SocialHandles }) {
  const { colors } = useAppTheme();
  if (!hasSocials(socials)) return null;
  return (
    <View style={styles.chips}>
      {SOCIAL_PLATFORMS.filter((p) => socials[p.key]).map((p) => {
        const handle = socials[p.key]!;
        return (
          <TouchableOpacity
            key={p.key}
            style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.bgCard }]}
            onPress={() => Linking.openURL(platformInfo(p.key).url(handle)).catch(() => {})}
            activeOpacity={0.8}
            accessibilityRole="link"
            accessibilityLabel={`${p.label}: @${handle}`}
          >
            <Ionicons name={p.icon} size={17} color={colors.textPrimary} />
            <Text style={[styles.chipText, { color: colors.textPrimary }]} numberOfLines={1}>@{handle}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  inputRow: { height: 54, borderRadius: 14, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 15, gap: 8 },
  at: { fontSize: 15, fontWeight: '600', marginRight: -4 },
  input: { ...singleLineInput, flex: 1, alignSelf: 'stretch', fontSize: 15 },
  error: { fontSize: 12, lineHeight: 17, marginTop: 6 },
  note: { fontSize: 12, lineHeight: 17 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, maxWidth: '100%' },
  chipText: { fontSize: 14, fontWeight: '600', flexShrink: 1 },
});
