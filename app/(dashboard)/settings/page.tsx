"use client";

/** Workspace settings: the connected Instagram accounts, the team, and this month's usage. */

import { Suspense } from "react";
import { InstagramConnectNotice } from "@/components/instagram-connect-notice";
import InstagramSection from "@/components/settings/instagram-section";
import TeamSection from "@/components/settings/team-section";
import { useSettings } from "@/components/settings/use-settings";

export default function SettingsPage() {
  const settings = useSettings();
  if (settings.loading) return <div className="panel rounded p-8 h-64" />;

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      {/* Shows the ?instagram= result the connect flow comes back with. It reads the URL, which a
          prerendered client page can only do inside Suspense, or the production build fails. */}
      <Suspense fallback={null}>
        <InstagramConnectNotice />
      </Suspense>

      <InstagramSection settings={settings} />
      <TeamSection settings={settings} />

      <section className="panel rounded p-4 sm:p-6">
        <h2 className="text-base font-semibold mb-6">Usage</h2>
        <div className="flex items-center justify-between gap-3 py-3">
          <div>
            <p className="text-sm font-medium text-foreground">DMs sent this month</p>
            <p className="text-xs text-muted mt-0.5">Self-hosted — no plan limits.</p>
          </div>
          <span className="text-sm font-semibold text-foreground">{settings.dmsSentMonth}</span>
        </div>
      </section>
    </div>
  );
}
