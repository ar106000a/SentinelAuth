# Example: a small game with accounts

Sign-up, sign-in, password reset, two-factor and account deletion with
[`@sentinelauth/expo`](../README.md). `screens/` is meant to be copied.

```bash
npm install
cp .env.example .env    # then fill in your two values
npx expo start
```

Register `com.example.game` in your SentinelAuth dashboard under Settings →
Mobile apps, then open the project in Expo Go on your phone.

## With packages that aren't on npm yet

From the root of this repository:

```bash
pnpm install
pnpm --filter @sentinelauth/types build
pnpm --filter @sentinelauth/sdk build
pnpm --filter @sentinelauth/expo build
pnpm --filter @sentinelauth/sdk --filter @sentinelauth/expo exec pnpm pack --pack-destination /tmp
cd packages/expo/example
npm install --no-save /tmp/sentinelauth-sdk-*.tgz /tmp/sentinelauth-expo-*.tgz
```

For an API on your computer, set `EXPO_PUBLIC_SENTINEL_API_URL` to the
computer's address in your network, such as `http://192.168.1.20:3000`. On the
phone, `localhost` is the phone itself.
