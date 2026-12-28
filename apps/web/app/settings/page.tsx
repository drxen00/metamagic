"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SERVER_KINDS } from "@metamagic/shared";
import { AutomationBoard, AutomationGroup } from "@/components/rules/automation-tile";
import { ArrTile, AutoRequestTile } from "@/components/settings/arr-settings";
import { DiscordTile } from "@/components/settings/discord-tile";
import { MdblistTile, MediuxTile, TmdbTile } from "@/components/settings/key-tiles";
import { PasswordTile } from "@/components/settings/password-tile";
import { ServerTile } from "@/components/settings/server-tile";
import { DONATE_URL } from "@/components/shell/app-bar";
import { GoldDollar } from "@/components/shell/gold-dollar";
import { Topbar } from "@/components/shell/topbar";
import { buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export default function SettingsPage() {
  return (
    <React.Suspense>
      <SettingsPageInner />
    </React.Suspense>
  );
}

function SettingsPageInner() {
  const router = useRouter();
  const params = useSearchParams();
  // Sent here to set something up, like the other server.
  const asked = params.get("connect") ?? params.get("open");
  const [open, setOpen] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!asked) return;
    setOpen(asked);
    router.replace("/settings");
  }, [asked]);
  const panel = (id: string) => ({ open: open === id, onOpenChange: (on: boolean) => setOpen(on ? id : null) });

  return (
    <main>
      <Topbar title="Settings" />
      <div className="space-y-10 p-4 md:p-8">
        <AutomationBoard search="">
          <AutomationGroup title="Media servers" about="Where your library lives. Connect one or both.">
            {SERVER_KINDS.map((kind) => (
              <ServerTile key={kind} kind={kind} {...panel(kind)} />
            ))}
          </AutomationGroup>
          <AutomationGroup title="Artwork, lists and scores" about="Where MetaMagic looks things up. Keys are stored encrypted.">
            <TmdbTile {...panel("tmdb")} />
            <MdblistTile {...panel("mdblist")} />
            <MediuxTile {...panel("mediux")} />
          </AutomationGroup>
          <AutomationGroup title="Downloads" about="Asks for the movies and seasons you’re missing.">
            <ArrTile kind="radarr" {...panel("radarr")} />
            <ArrTile kind="sonarr" {...panel("sonarr")} />
            <AutoRequestTile {...panel("auto-request")} />
          </AutomationGroup>
          <AutomationGroup title="Messages and sign-in" about="What MetaMagic tells you, and your password.">
            <DiscordTile {...panel("discord")} />
            <PasswordTile {...panel("password")} />
          </AutomationGroup>
        </AutomationBoard>
        <SupportCard />
      </div>
    </main>
  );
}

function SupportCard() {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 border-[#d4a017]/35 bg-[#d4a017]/5 p-5">
      <div className="min-w-0 flex-1 basis-72">
        <h2 className="flex items-center gap-2 font-medium">
          <GoldDollar className="h-5 w-5" /> Support MetaMagic
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          MetaMagic is built and maintained by one person, and it’s free. If it’s made your library
          nicer to live with, you can chip in to keep it going.
        </p>
      </div>
      <a href={DONATE_URL} target="_blank" rel="noreferrer" className={buttonClass({ variant: "outline" })}>
        <GoldDollar className="h-4 w-4" /> Buy me a coffee
      </a>
    </Card>
  );
}
