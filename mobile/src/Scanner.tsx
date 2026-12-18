import { CameraView, scanFromURLAsync, useCameraPermissions } from 'expo-camera';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Action, colors, Mast, styles } from './ui';

export function Scanner({ read }: { read: (text: string) => void }) {
  const [permission, request, refresh] = useCameraPermissions();
  const [picking, setPicking] = useState(false);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const requested = useRef(false);
  const busy = useRef(false);

  useEffect(() => {
    if (permission?.status === 'undetermined' && !requested.current) {
      requested.current = true;
      request().catch(() => setUnavailable(true));
    }
  }, [permission, request]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setActive(state === 'active');
      if (state === 'active') {
        refresh().then(() => setUnavailable(false)).catch(() => setUnavailable(true));
      }
    });
    return () => subscription.remove();
  }, [refresh]);

  async function photo() {
    if (busy.current) return;
    busy.current = true;
    setPicking(true);
    setError('');
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: ['images'] });
      if (!result.canceled) {
        const uri = result.assets[0]?.uri;
        if (!uri || !/^(file|content):\/\//.test(uri)) throw Error();
        const codes = await scanFromURLAsync(uri, ['qr']);
        read(codes[0]?.data ?? '');
        return;
      }
    } catch {
      setError('Could not read this photo.');
    }
    busy.current = false;
    setPicking(false);
  }

  const camera = permission?.granted && !unavailable;
  const off = unavailable || permission?.status === 'denied';
  return (
    <ScrollView contentContainerStyle={[styles.paper, scanner.layout]}>
      <Mast />
      <View style={styles.actions}>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.body}>
          {error || (off ? 'The camera is off.' : 'Point at a receipt square.')}
        </Text>
        {camera && (
          <View style={scanner.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {active && !picking && (
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onMountError={() => setUnavailable(true)}
                onBarcodeScanned={({ data, type }) => {
                  if (busy.current || type !== 'qr') return;
                  busy.current = true;
                  read(data);
                }}
              />
            )}
          </View>
        )}
      </View>
      <View style={styles.actions}>
        <Action primary label="Read a photo" disabled={picking} onPress={photo} />
        {off && <Action label="Open settings" onPress={() => {
          Linking.openSettings().catch(() => setError('Could not open settings.'));
        }} />}
      </View>
    </ScrollView>
  );
}

const scanner = StyleSheet.create({
  layout: { flexGrow: 1, justifyContent: 'space-between' },
  frame: { aspectRatio: 1, width: '100%', borderWidth: 2, borderColor: colors.line, backgroundColor: colors.field },
});
