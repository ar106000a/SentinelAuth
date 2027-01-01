"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { Pager } from "@/components/ui/Pager";
import { SearchInput } from "@/components/ui/SearchInput";
import { Segmented } from "@/components/ui/Segmented";
import { Select } from "@/components/ui/Select";
import { SettingRow } from "@/components/ui/SettingRow";
import { Detail, SidePanel } from "@/components/ui/SidePanel";
import { Switch } from "@/components/ui/Switch";
import { TabPanel, Tabs } from "@/components/ui/Tabs";

const TABS = [
  { value: "one", label: "First" },
  { value: "two", label: "Second", note: "Unsaved changes" },
] as const;

export function DashboardPieces() {
  const [tab, setTab] = useState<"one" | "two">("one");
  const [range, setRange] = useState("7");
  const [on, setOn] = useState(true);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Page header"
        description="One line about the page."
        actions={
          <Segmented
            label="Period"
            options={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
            ]}
            value={range}
            onChange={setRange}
          />
        }
      />
      <div className="flex flex-wrap gap-2">
        <SearchInput placeholder="Search" aria-label="Search" />
        <Select aria-label="Filter">
          <option>All events</option>
          <option>Sign-ins</option>
        </Select>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Open side panel
        </Button>
      </div>
      <Tabs label="Example" tabs={TABS} value={tab} onChange={setTab} />
      <TabPanel value="one" current={tab}>
        <Card>
          <SettingRow
            title="A setting"
            description="What it does on the left, its control on the right."
          >
            <Switch checked={on} onCheckedChange={setOn} label="A setting" />
          </SettingRow>
        </Card>
      </TabPanel>
      <TabPanel value="two" current={tab}>
        <p className="text-body">Both panels stay mounted.</p>
      </TabPanel>
      <Pager
        page={page}
        pageSize={20}
        shown={20}
        total={60}
        totalPages={3}
        noun={["event", "events"]}
        onPage={setPage}
      />
      <SidePanel
        open={open}
        onOpenChange={setOpen}
        title="Side panel"
        description="Details of a row in a list"
        footer={<Button variant="danger">Delete</Button>}
      >
        <dl>
          <Detail label="Status">On</Detail>
          <Detail label="IP address" mono>
            203.0.113.4
          </Detail>
        </dl>
      </SidePanel>
    </div>
  );
}
