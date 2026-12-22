import type { Metadata } from "next";
import { UsersTable } from "@/components/app/UsersTable";

export const metadata: Metadata = { title: "Users · SentinelAuth" };

export default function UsersPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-display-xl">Users</h1>
      <UsersTable />
    </div>
  );
}
