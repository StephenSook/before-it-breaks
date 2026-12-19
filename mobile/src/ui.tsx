import { Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

export const colors = {
  page: '#000000', ink: '#f5ece8', quiet: '#b3a39e', line: '#e6261a',
  field: '#1c0503', go: '#ff1207', stop: '#ff5a4a',
};

export const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  paper: { width: '100%', maxWidth: 672, alignSelf: 'center', padding: 16, paddingBottom: 32, gap: 24 },
  mast: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  privacy: { marginLeft: 'auto', minHeight: 40, justifyContent: 'center' },
  stamp: { width: 40, height: 40, marginLeft: -8 },
  body: { fontFamily: 'GeistMono', fontSize: 16, color: colors.ink, letterSpacing: -0.25 },
  muted: { color: colors.quiet, fontSize: 14 },
  mark: { fontFamily: 'Archivo', fontSize: 40, color: colors.ink },
  stack: { gap: 12 },
  actions: { gap: 16 },
  button: {
    borderWidth: 2, borderColor: colors.go, padding: 12, minHeight: 52,
    justifyContent: 'center', alignItems: 'center',
  },
  primary: { backgroundColor: colors.go },
  label: { textAlign: 'center', fontSize: 18 },
  pressed: { opacity: 0.72 },
});

export function Mast({ onPrivacyError }: { onPrivacyError?: () => void }) {
  return (
    <View style={styles.mast}>
      <Image accessible={false} source={require('../assets/icon.png')} style={styles.stamp} />
      <Text style={[styles.body, { flexShrink: 1 }]}>before it breaks</Text>
      {onPrivacyError && (
        <Pressable
          accessibilityRole="link" accessibilityLabel="Privacy policy, opens in your browser"
          style={({ pressed }) => [styles.privacy, pressed && styles.pressed]}
          onPress={() => Linking.openURL('https://beforeitbreaks.vercel.app/privacy').catch(onPrivacyError)}
        >
          <Text style={[styles.body, styles.muted, { textDecorationLine: 'underline' }]}>Privacy</Text>
        </Pressable>
      )}
    </View>
  );
}

export function Action({ label, onPress, primary = false, disabled = false }: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      style={({ pressed }) => [styles.button, primary && styles.primary, pressed && styles.pressed]}
      onPress={onPress}
    >
      <Text style={[styles.body, styles.label, primary && { color: colors.page }]}>{label}</Text>
    </Pressable>
  );
}
