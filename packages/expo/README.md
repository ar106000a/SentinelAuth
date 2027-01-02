# @sentinelauth/expo

SentinelAuth for mobile apps built with [Expo](https://expo.dev) (React Native),
on iOS and Android: ready-made sign-in screens, `useAuth()`, and sessions kept in
the phone's Keychain or Keystore. Email and password, emailed codes and
two-factor. Sign-in with Google or Apple isn't in this version.

Needs Expo SDK 57 or later. Works in Expo Go, so you can try it on your phone
without Xcode or Android Studio.

## Set up

```bash
npx expo install @sentinelauth/expo expo-secure-store expo-crypto expo-constants react-native-safe-area-context
```

**1. Give the app its ids,** if it has none yet. They are the names the app gets
in the stores.

```json
// app.json
{
  "expo": {
    "ios": { "bundleIdentifier": "com.yourcompany.app" },
    "android": { "package": "com.yourcompany.app" }
  }
}
```

**2. Register them** in your SentinelAuth dashboard under Settings → Mobile apps.
Without that, every request is refused with `APP_NOT_ALLOWED`.

**3. Settings.** Both values are in the dashboard under API keys. Never put your
secret key (`sk_…`) in an app: anyone can read what an app contains.

```bash
# .env
EXPO_PUBLIC_SENTINEL_API_URL=https://api.sentinelauth.org
EXPO_PUBLIC_SENTINEL_PUBLISHABLE_KEY=pk_your_key
```

**4. The provider and the sign-in screens.**

```tsx
// App.tsx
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
```

That is all: sign-up, email code, sign-in, password reset and the second step are
in `<SentinelAuthFlow />`. The
[example app](https://github.com/ar106000a/SentinelAuth/tree/main/packages/expo/example)
also has screens to copy for turning on two-factor and for deleting the account.

## Who is signed in

```tsx
const { status, user, getToken, signOut } = useAuth();
```

| `status`          | Meaning                                                            |
| ----------------- | ------------------------------------------------------------------ |
| `loading`         | The stored session is being checked.                               |
| `authenticated`   | Signed in. `user` has `id`, `email` and `isVerified`.              |
| `offline`         | There is a session, but the server can't be reached to confirm it. |
| `unauthenticated` | Nobody is signed in.                                               |

In `offline`, `user` is the last one known and `getToken()` gives `null`. Decide
what your app allows then. It checks again when the app comes to the front and
when you call `getToken()`.

`<SignedIn>` and `<SignedOut>` do the simple cases. Neither shows anything while
`loading` or `offline`.

## Your own backend

Send the access token, and check it there on every request:

```ts
const token = await getToken();
if (token) {
  await fetch("https://api.yourcompany.com/scores", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}
```

It is a signed JWT. Check it with the keys at
`https://api.sentinelauth.org/tenants/<your tenant id>/.well-known/jwks.json`, as
in [Verify access tokens](https://docs.sentinelauth.org/backend/verify-tokens/).

## Your own look

```tsx
<SentinelAuthFlow theme={{ primaryColor: "#e11d48", borderRadius: 16 }} />
```

Also `buttonTextColor`, `textColor`, `mutedTextColor`, `borderColor`,
`errorColor`, `backgroundColor`, `inputBackground` and `fontFamily`. Without them
the screens follow the phone's light or dark mode. `initialStep="sign-up"` starts
with creating an account.

For screens of your own, `useSentinelAuth()` gives you the client: `register()`,
`verifyEmail()`, `login()`, `verifyMfa()`, `verifyRecoveryCode()`,
`forgotPassword()`, `resetPassword()`, `setupMfa()`, `deleteAccount()` and the
rest of
[the SDK's methods](https://github.com/ar106000a/SentinelAuth/tree/main/sdk#readme).

## Before you publish in the stores

- **Account deletion.** Apple and Google Play require it inside the app when
  people can sign up there. `deleteAccount()` deletes the account at SentinelAuth;
  delete what your own server stores as well. Google Play also asks for a web page
  where people can request it. That page has to be yours.
- **Playing without an account.** Apple doesn't allow an app to demand a sign-in
  that it doesn't need. Let people play as a guest, or give the account a use,
  such as keeping their progress.
- **Privacy forms.** For each sign-in SentinelAuth stores the email address, a
  user id, a random id for this installation, the IP address and the rough
  location that follows from it. They are used to sign people in and to protect
  accounts, not for advertising.

## Good to know

- **Bot check.** It needs a web page. While it is on in your dashboard, nobody can
  create an account in the app; signing in works.
- **How long a session lasts.** With the default settings, 90 days without opening
  the app, and a year in any case. Losing the connection doesn't sign anyone out.
  Resetting the password ends all sessions.
- **Phones only.** It doesn't run in Expo's web version, because a browser has no
  Keychain. Use [`@sentinelauth/react`](https://www.npmjs.com/package/@sentinelauth/react)
  on websites; the accounts are the same.
- **Uninstalling on iOS** doesn't empty the Keychain, so people can still be
  signed in after installing the app again. Android deletes everything.
- **The app's id is not a secret** and proves nothing: any program can send it.
  What protects accounts are passwords, limits and the risk check.
- **Lost authenticator app.** A recovery code signs a person in once. Replacing
  the authenticator app isn't in these screens; use `startPhoneReplacement()`,
  `confirmPhoneReplacement()` and `finishPhoneReplacement()` for it.
