import { UserX } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { SignalLine } from "@/components/ui/SignalLine";
import { Input } from "@/components/ui/Input";
import { ChartDemo } from "./ChartDemo";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Badge, RiskBadge, RiskScore } from "@/components/ui/Badge";
import { Meter } from "@/components/ui/Meter";
import { Notice } from "@/components/ui/Notice";
import { InteractivePrimitives } from "./InteractivePrimitives";
import { DashboardPieces } from "./DashboardPieces";

const SAMPLE_SCORES = [0.04, 0.18, 0.33, 0.49, 0.51, 0.67, 0.82, 0.96];

const SAMPLE_ROWS = [
  { ip: "203.0.113.4", hour: "14:02 UTC", newDevice: false, score: 0.06 },
  { ip: "198.51.100.9", hour: "03:41 UTC", newDevice: true, score: 0.71 },
  { ip: "192.0.2.17", hour: "22:15 UTC", newDevice: true, score: 0.93 },
];

export default function DesignSystemPage() {
  return (
    <main className="min-h-screen bg-[var(--color-base)] px-8 py-12">
      <div className="mx-auto max-w-3xl space-y-12">
        <header className="space-y-2">
          <h1 className="text-display-xl">Design tokens & primitives</h1>
          <p className="text-body text-[var(--color-text-secondary)]">
            Every primitive rendered against real values, not placeholders.
          </p>
        </header>

        <section className="space-y-4">
          <h2 className="text-display-md">Signal line</h2>
          <Card className="p-5 space-y-4">
            <SignalLine />
            <p className="text-caption">
              Static — used as a structural accent.
            </p>
            <SignalLine loading />
            <p className="text-caption">
              Loading — the same gradient, animated. This is the app&apos;s
              loading indicator.
            </p>
          </Card>
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Buttons</h2>
          <Card className="p-5 flex flex-wrap items-center gap-3">
            <Button variant="primary">Save settings</Button>
            <Button variant="secondary">View details</Button>
            <Button variant="ghost">Dismiss</Button>
            <Button variant="danger">Revoke key</Button>
            <Button variant="primary" disabled>
              Disabled
            </Button>
            <Button variant="outline">Outline</Button>
          </Card>
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Input</h2>
          <Card className="p-5 max-w-sm space-y-4">
            <Input label="Email" type="email" placeholder="admin@acme.com" />
            <Input
              label="Password"
              type="password"
              error="Password must be at least 12 characters."
            />
          </Card>
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Risk badge — continuous gradient</h2>
          <Card signal className="p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle>Recent login attempts</CardTitle>
            </CardHeader>
            <CardContent className="px-0 pb-0 pt-4">
              <ul className="space-y-3">
                {SAMPLE_SCORES.map((score) => (
                  <li
                    key={score}
                    className="flex items-center justify-between border-b border-[var(--color-border)] pb-3 last:border-0 last:pb-0"
                  >
                    <span className="text-body text-[var(--color-text-secondary)]">
                      score {score.toFixed(2)}
                    </span>
                    <RiskBadge score={score} />
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Table</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP address</TableHead>
                <TableHead>Time</TableHead>
                <TableHead>New device</TableHead>
                <TableHead>Risk</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {SAMPLE_ROWS.map((row) => (
                <TableRow key={row.ip}>
                  <TableCell className="text-data">{row.ip}</TableCell>
                  <TableCell className="text-data">{row.hour}</TableCell>
                  <TableCell>{row.newDevice ? "Yes" : "No"}</TableCell>
                  <TableCell>
                    <RiskBadge score={row.score} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Dialog & toast</h2>
          <Card className="p-5">
            <InteractivePrimitives />
          </Card>
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Empty state</h2>
          <Card>
            <EmptyState
              icon={<UserX />}
              title="No users yet"
              description="Users will appear here once they register through your app."
              action={
                <Button variant="secondary" size="sm">
                  View integration docs
                </Button>
              }
            />
          </Card>
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Loading skeleton</h2>
          <Card className="p-5 space-y-3">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-64" />
            <Skeleton className="h-4 w-40" />
          </Card>
        </section>

        <section className="app-shell space-y-4">
          <h2 className="text-display-md">Dashboard pieces</h2>
          <p className="text-caption">
            Inside <code>.app-shell</code>, where body text and controls are a
            size smaller.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Badge>Off</Badge>
            <Badge variant="success">On</Badge>
            <Badge variant="warning">Unverified</Badge>
            <Badge variant="danger">Frozen</Badge>
            <span className="text-body">
              <RiskScore score={0.71} />
            </span>
          </div>
          <Notice>Something to know about the page.</Notice>
          <Notice tone="warning">Something that needs attention soon.</Notice>
          <Notice tone="danger">Something that is stopped now.</Notice>
          <Card className="grid gap-6 p-5 sm:grid-cols-3">
            <Meter label="Under the limit" used={320} limit={1000} />
            <Meter label="From 80%" used={870} limit={1000} />
            <Meter label="At the limit" used={1000} limit={1000} />
          </Card>
          <DashboardPieces />
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Charts</h2>
          <ChartDemo />
        </section>

        <section className="space-y-4">
          <h2 className="text-display-md">Type scale</h2>
          <Card className="p-5 space-y-3">
            <p className="text-display-xl">Display XL — Space Grotesk 600</p>
            <p className="text-display-lg">Display LG — Space Grotesk 600</p>
            <p className="text-display-md">Display MD — Space Grotesk 600</p>
            <p className="text-title">Title, for a dashboard page</p>
            <p className="text-heading">Heading, for a block on it</p>
            <p className="text-body">Body — Inter 400, for copy and labels.</p>
            <p className="text-caption">
              Caption — Inter 400, muted, for metadata.
            </p>
            <p className="text-data text-lg">
              pk_3f9a — JetBrains Mono, for keys, IDs and addresses.
            </p>
          </Card>
        </section>
      </div>
    </main>
  );
}
