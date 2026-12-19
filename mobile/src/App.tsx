import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { Result } from './Result';
import { Scanner } from './Scanner';
import { checkerHtml, parseSquare, type Square } from './square';
import { Action, Mast, styles } from './ui';
import type { Site } from './verify-in-page';

const verifier: string = require('../.generated/checker.json');
type Screen =
  | { kind: 'scan' }
  | { kind: 'check'; square: Square }
  | { kind: 'result'; square: Square; sites: Site[] }
  | { kind: 'refused' | 'failed' };

function Check({ square, finish }: { square: Square; finish: (screen: Screen) => void }) {
  const [source] = useState(() => ({ html: checkerHtml(verifier, square.receipts), baseUrl: 'about:blank' }));
  useEffect(() => {
    const timer = setTimeout(() => finish({ kind: 'failed' }), 15000);
    return () => clearTimeout(timer);
  }, [finish]);

  function receive(data: string) {
    try {
      const sites = JSON.parse(data);
      if (sites === null) return finish({ kind: 'refused' });
      if (!Array.isArray(sites) || sites.length !== square.receipts.length ||
          !sites.every(site => site?.record?.word && Array.isArray(site.problems))) throw Error();
      finish({ kind: 'result', square, sites });
    } catch {
      finish({ kind: 'failed' });
    }
  }

  return (
    <View style={styles.paper}>
      <Text accessibilityLiveRegion="polite" style={styles.body}>Checking the receipt...</Text>
      <View style={hidden} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <WebView
          source={source}
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={({ url }) => url === 'about:blank'}
          allowFileAccess={false}
          allowUniversalAccessFromFileURLs={false}
          javaScriptCanOpenWindowsAutomatically={false}
          domStorageEnabled={false}
          incognito
          onMessage={({ nativeEvent }) => receive(nativeEvent.data)}
          onError={() => finish({ kind: 'failed' })}
          onContentProcessDidTerminate={() => finish({ kind: 'failed' })}
          onRenderProcessGone={() => finish({ kind: 'failed' })}
        />
      </View>
    </View>
  );
}

const hidden = StyleSheet.create({
  view: { position: 'absolute', height: 1, width: 1, opacity: 0 },
}).view;

function Reader() {
  const [screen, setScreen] = useState<Screen>({ kind: 'scan' });
  const reset = () => setScreen({ kind: 'scan' });
  switch (screen.kind) {
    case 'scan':
      return <Scanner read={text => {
        const square = parseSquare(text);
        setScreen(square ? { kind: 'check', square } : { kind: 'refused' });
      }} />;
    case 'check':
      return <Check square={screen.square} finish={setScreen} />;
    case 'result':
      return <Result sites={screen.sites} square={screen.square} reset={reset} />;
    default:
      return (
        <ScrollView contentContainerStyle={styles.paper}>
          <Mast />
          <Text accessibilityRole="alert" style={styles.mark}>
            {screen.kind === 'refused' ? 'This square is not a receipt.' : 'The checker could not run.'}
          </Text>
          <Action primary label="Scan another" onPress={reset} />
        </ScrollView>
      );
  }
}

export default function App() {
  const [loaded, error] = useFonts({
    Archivo: require('../assets/Archivo.ttf'),
    GeistMono: require('../assets/GeistMono.ttf'),
  });
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.page}>
        <StatusBar style="light" />
        {(loaded || error) && <Reader />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
