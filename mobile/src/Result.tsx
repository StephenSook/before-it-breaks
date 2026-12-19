import { useEffect, useState } from 'react';
import { AccessibilityInfo, Linking, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { Square } from './square';
import type { Site } from './verify-in-page';
import { Action, colors, Mast, styles } from './ui';

const counts = [
  ['old', 'App today'], ['new', 'Repaired'], ['counted', 'Counted one by one'],
] as const;

function Verdict({ site, compact }: { site: Site; compact: boolean }) {
  const { word } = site.record;
  const { width, fontScale } = useWindowDimensions();
  const same = word === 'SAME ANSWER';
  const pending = word === 'NOT PROVEN';
  // Keep whole words together at large text sizes. The condensed headline can wrap between words.
  const longest = Math.max(...word.split(' ').map(part => part.length));
  const available = Math.min(width || 390, 672) - 32 - (same && !compact ? 44 : 0);
  const size = Math.min(compact ? 32 : 56, available / (longest * 0.52 * fontScale));
  return (
    <View style={[sheet.verdict, pending && sheet.dashed]}>
      <Text accessibilityRole="header" style={[styles.mark, {
        fontSize: size, flexShrink: 1, color: same || pending ? colors.ink : colors.go,
      }]}>{word}</Text>
      {same && !compact && <View style={sheet.equal} />}
    </View>
  );
}

function Counts({ site }: { site: Site }) {
  const { width, fontScale } = useWindowDimensions();
  const stack = width / fontScale < 320;
  const { record, day, app, pull } = site;
  if (!day || !record.shown) return null;
  const shown = record.shown;
  return (
    <View style={styles.stack}>
      <View style={sheet.byline}>
        <Text style={styles.body}>{app || 'Unnamed app'}</Text>
        <Text style={[styles.body, styles.muted]}>{day}</Text>
      </View>
      {record.scope === 'call' && <Text style={styles.body}>ONE CALL</Text>}
      {pull && <Text style={styles.body}>Pull request {pull}</Text>}
      {counts.map(([field, caption]) => {
        const label = field === 'new' && pull ? "The pull request's version" : caption;
        const different = field === 'new' && record.word === 'DIFFERENT ANSWER';
        const value = shown[field]?.toLocaleString('en-US') ?? 'No count';
        return (
          <View key={field} style={[sheet.count, stack && sheet.stacked]} accessible
            accessibilityLabel={label + ', ' + value + (different ? ', Different' : '')}>
            <Text style={[styles.body, different && sheet.alert]}>{label}</Text>
            <View>
              <Text style={[styles.mark, sheet.number, different && sheet.crossed]}>{value}</Text>
              {different && <Text style={[styles.body, sheet.alert]}>Different</Text>}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function notes(site: Site, set: boolean, shared: string) {
  const { record, caution } = site;
  const { scope, word, message, agedDays } = record;
  if (set) {
    return [
      scope === 'call' && 'One Jira call only.',
      record.cautions.includes('asked-as-you-not-as-the-app') && 'Asked as you.',
      !shared && caution,
    ];
  }
  if (!site.day) {
    return [
      message,
      word === 'NOT SIGNED BY US' && 'We do not know the key that signed this receipt.',
      word === 'CHANGED AFTER SIGNING' && 'The signature does not match this receipt.',
    ];
  }
  const version = site.pull ? "the pull request's version" : 'the repair';
  const asUser = record.cautions.includes('asked-as-you-not-as-the-app');
  return [
    message,
    scope === 'call'
      ? 'We checked one Jira call. Your code was not run.'
      : 'We compared what the original code and ' + version + ' returned for one input, person and time.',
    asUser && 'Asked as you: ' + word,
    asUser && 'Asked as the app: NOT PROVEN',
    caution,
    'Signed by our app. It shows this receipt was not changed. It does not prove our app is right.',
    agedDays === 0 ? 'Under a day old.' : agedDays + (agedDays === 1 ? ' day old.' : ' days old.'),
  ];
}

export function Result({ sites, square, reset }: { sites: Site[]; square: Square; reset: () => void }) {
  const [failed, setFailed] = useState(false);
  const first = sites[0]!;
  const set = sites.length > 1;
  const valid = sites.every(site => !site.problems.length);
  const shared = set && sites.every(site => site.caution === first.caution) ? first.caution : '';
  const title = valid ? (first.pull ? 'One pull request' : 'One repair') + ', ' + sites.length + ' sites' : 'Set not proven';
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(set ? title : first.record.word);
  }, [set, title, first]);

  return (
    <ScrollView contentContainerStyle={styles.paper}>
      <Mast onPrivacyError={() => setFailed(true)} />
      {set && <Text accessibilityRole="header" style={styles.mark}>{title}</Text>}
      {sites.map((site, i) => (
        <View key={i} style={[styles.actions, set && sheet.site]}>
          {set && <Text accessibilityRole="header" style={styles.body}>Site {i + 1}</Text>}
          <Verdict site={site} compact={set} />
          <Counts site={site} />
          {set && site.problems.map(line => <Text key={line} style={[styles.body, sheet.alert]}>{line}</Text>)}
          {notes(site, set, shared).map(line => line ? <Text key={line} style={[styles.body, styles.muted]}>{line}</Text> : null)}
        </View>
      ))}
      {!!shared && <Text style={[styles.body, styles.muted]}>{shared}</Text>}
      <Text style={styles.body}>Checked on this phone. Nothing was sent.</Text>
      <View style={styles.actions}>
        <Action primary label="Scan another" onPress={reset} />
        <Action label="Open the full receipt" onPress={() => {
          Linking.openURL(square.link).catch(() => setFailed(true));
        }} />
        {failed && <Text accessibilityRole="alert" style={styles.body}>Could not open the browser.</Text>}
      </View>
    </ScrollView>
  );
}

const sheet = StyleSheet.create({
  verdict: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dashed: { borderBottomWidth: 3, borderColor: colors.ink, borderStyle: 'dashed', paddingBottom: 8 },
  equal: { width: 36, height: 20, borderColor: colors.ink, borderTopWidth: 6, borderBottomWidth: 6 },
  byline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  count: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, paddingTop: 12, borderTopWidth: 1, borderColor: colors.line,
  },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  number: { fontSize: 32, fontVariant: ['tabular-nums'] },
  crossed: { color: colors.go, textDecorationLine: 'line-through' },
  alert: { color: colors.stop },
  site: { borderTopWidth: 2, borderColor: colors.line, paddingTop: 16 },
});
