/** What the sign-in screens are made of. */
import { useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import type { ResolvedTheme } from "./theme.js";

interface Themed {
  theme: ResolvedTheme;
}

export function Paragraph({
  theme,
  children,
  heading,
}: Themed & { children: ReactNode; heading?: boolean }) {
  return (
    <Text
      accessibilityRole={heading ? "header" : undefined}
      style={[
        heading ? styles.heading : styles.text,
        { color: theme.textColor, fontFamily: theme.fontFamily },
      ]}
    >
      {children}
    </Text>
  );
}

export function ErrorText({ theme, message }: Themed & { message: string }) {
  if (!message) return null;
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        styles.text,
        { color: theme.errorColor, fontFamily: theme.fontFamily },
      ]}
    >
      {message}
    </Text>
  );
}

export function Field({
  theme,
  label,
  children,
  ...input
}: Themed & { label: string; children?: ReactNode } & TextInputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text
        style={[
          styles.label,
          { color: theme.textColor, fontFamily: theme.fontFamily },
        ]}
      >
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={theme.mutedTextColor}
        {...input}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          styles.input,
          {
            color: theme.textColor,
            backgroundColor: theme.inputBackground,
            borderColor: focused ? theme.primaryColor : theme.borderColor,
            borderRadius: theme.borderRadius,
            fontFamily: theme.fontFamily,
          },
        ]}
      />
      {children}
    </View>
  );
}

export function PasswordField({
  theme,
  ...input
}: Themed & { label: string } & TextInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <Field theme={theme} secureTextEntry={!visible} {...input}>
      <LinkButton
        theme={theme}
        title={visible ? "Hide password" : "Show password"}
        onPress={() => setVisible(!visible)}
      />
    </Field>
  );
}

export function CodeField({
  theme,
  onChange,
  ...input
}: Themed & { value: string; onChange: (code: string) => void }) {
  return (
    <Field
      theme={theme}
      label="6-digit code"
      inputMode="numeric"
      autoComplete="one-time-code"
      // A pasted code may contain spaces, so no maxLength.
      onChangeText={(text) => onChange(text.replace(/\D/g, "").slice(0, 6))}
      {...input}
    />
  );
}

interface ButtonProps extends Themed {
  title: string;
  onPress: () => void;
  busy?: boolean;
}

export function PrimaryButton({ theme, title, onPress, busy }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: theme.primaryColor,
          borderRadius: theme.borderRadius,
          opacity: pressed || busy ? 0.7 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={theme.buttonTextColor} />
      ) : (
        <Text
          style={[
            styles.buttonText,
            { color: theme.buttonTextColor, fontFamily: theme.fontFamily },
          ]}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function LinkButton({ theme, title, onPress, busy }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.link,
        { opacity: pressed || busy ? 0.6 : 1 },
      ]}
    >
      <Text
        style={[
          styles.linkText,
          { color: theme.primaryColor, fontFamily: theme.fontFamily },
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 22, fontWeight: "600" },
  text: { fontSize: 15, lineHeight: 21 },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: "500" },
  // 16 or more: iOS browsers zoom in on smaller text.
  input: {
    borderWidth: 1,
    fontSize: 16,
    minHeight: 48,
    paddingHorizontal: 12,
  },
  // 44 points and more are easy to hit.
  button: { alignItems: "center", justifyContent: "center", minHeight: 48 },
  buttonText: { fontSize: 16, fontWeight: "600" },
  link: { alignSelf: "flex-start", justifyContent: "center", minHeight: 44 },
  linkText: { fontSize: 15, fontWeight: "500" },
});
