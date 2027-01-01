/** Plain parts for the example. Use your app's own instead. */
import { useRef, useState, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  type TextInputProps,
} from "react-native";

const useColors = () =>
  useColorScheme() === "dark"
    ? { text: "#f3f4f6", back: "#111827", line: "#4b5563", error: "#fca5a5" }
    : { text: "#1f2937", back: "#ffffff", line: "#d1d5db", error: "#b91c1c" };

export function Page({ children }: { children: ReactNode }) {
  return (
    // Keeps the button in sight: a number pad has no return key.
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.fill, { backgroundColor: useColors().back }]}
    >
      <ScrollView
        contentContainerStyle={styles.page}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Title({ children }: { children: string }) {
  return (
    <Text
      accessibilityRole="header"
      style={[styles.title, { color: useColors().text }]}
    >
      {children}
    </Text>
  );
}

export function Body({ children }: { children: string }) {
  return (
    <Text selectable style={[styles.body, { color: useColors().text }]}>
      {children}
    </Text>
  );
}

export function ErrorText({ children }: { children: string }) {
  const { error } = useColors();
  if (!children) return null;
  return (
    <Text accessibilityRole="alert" style={[styles.body, { color: error }]}>
      {children}
    </Text>
  );
}

export function Input({ label, ...props }: { label: string } & TextInputProps) {
  const { text, line } = useColors();
  return (
    <>
      <Text style={[styles.body, { color: text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        {...props}
        style={[styles.input, { color: text, borderColor: line }]}
      />
    </>
  );
}

export function Action({
  title,
  onPress,
  disabled,
}: {
  title: string;
  onPress: () => unknown;
  disabled?: boolean;
}) {
  const { text, line } = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={() => void onPress()}
      style={({ pressed }) => [
        styles.action,
        { borderColor: line, opacity: pressed || disabled ? 0.6 : 1 },
      ]}
    >
      <Text style={[styles.body, { color: text }]}>{title}</Text>
    </Pressable>
  );
}

/** Runs one thing at a time and keeps its error message. */
export function useTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const run = async (task: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { flexGrow: 1, gap: 16, justifyContent: "center", padding: 24 },
  title: { fontSize: 24, fontWeight: "600" },
  body: { fontSize: 16, lineHeight: 22 },
  input: {
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 16,
    minHeight: 48,
    paddingHorizontal: 12,
  },
  action: {
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 12,
  },
});
