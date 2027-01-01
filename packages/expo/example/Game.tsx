import { useAuth } from "@sentinelauth/expo";
import { useState } from "react";
import { Action, Body, Page, Title } from "./screens/ui";
import { DeleteAccount } from "./screens/DeleteAccount";
import { TwoFactor } from "./screens/TwoFactor";

export function Game() {
  const { status, user, signOut } = useAuth();
  const [screen, setScreen] = useState<"game" | "two-factor" | "delete">(
    "game"
  );
  const [points, setPoints] = useState(0);
  const back = () => setScreen("game");

  if (screen === "two-factor") return <TwoFactor onDone={back} />;
  if (screen === "delete") return <DeleteAccount onCancel={back} />;

  return (
    <Page>
      <Title>{`${points} points`}</Title>
      <Body>{`Playing as ${user?.email ?? "a player"}`}</Body>
      {status === "offline" && (
        <Body>No connection. Your account comes back when you are online.</Body>
      )}
      <Action title="Score a point" onPress={() => setPoints(points + 1)} />
      {status === "authenticated" && (
        <>
          <Action
            title="Two-factor sign-in"
            onPress={() => setScreen("two-factor")}
          />
          <Action
            title="Delete my account"
            onPress={() => setScreen("delete")}
          />
        </>
      )}
      <Action title="Sign out" onPress={signOut} />
    </Page>
  );
}
