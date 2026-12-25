import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';

import { ToastHost } from '@/components';
import { useColors } from '@/theme';

export default function AuthLayout() {
  const c = useColors();
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }} />
      <ToastHost />
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
