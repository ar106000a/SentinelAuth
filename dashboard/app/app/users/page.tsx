import type { Metadata } from "next";
import { UsersTable } from "@/components/app/UsersTable";

export const metadata: Metadata = { title: "Users · SentinelAuth" };

export default function UsersPage() {
  return <UsersTable />;
}
