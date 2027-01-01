import {
  SentinelAuthFlow,
  SentinelAuthProvider,
  useAuth,
} from "@sentinelauth/expo";
import { ActivityIndicator, useColorScheme } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Game } from "./Game";

export default function App() {
  // Behind the status bar: the same colours as the sign-in screens.
  const backgroundColor = useColorScheme() === "dark" ? "#111827" : "#ffffff";
  return (
    <SentinelAuthProvider
      apiUrl={process.env.EXPO_PUBLIC_SENTINEL_API_URL!}
      publishableKey={process.env.EXPO_PUBLIC_SENTINEL_PUBLISHABLE_KEY!}
    >
      <SafeAreaProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor }}>
          <Screen />
        </SafeAreaView>
      </SafeAreaProvider>
    </SentinelAuthProvider>
  );
}

function Screen() {
  const { status } = useAuth();
  if (status === "loading") return <ActivityIndicator style={{ flex: 1 }} />;
  if (status === "unauthenticated") return <SentinelAuthFlow />;
  // Signed in, or "offline": signed in before, but there is no connection.
  return <Game />;
}
