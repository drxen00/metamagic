"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Image, Layers, Star } from "lucide-react";
import type { IntegrationsStatus } from "@metamagic/shared";
import { api } from "@/lib/api";
import { MediuxImportPanel } from "@/components/library/mediux-import-panel";
import { AutomationTile } from "@/components/rules/automation-tile";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/ui/error-note";
import { Check, Input, Label } from "@/components/ui/input";
import { A, B, type Panel } from "./text";

const useIntegrations = () =>
  useQuery({
    queryKey: ["integrations"],
    queryFn: () => api<IntegrationsStatus>("/api/settings/integrations"),
  });

/** One key and its own Save button. */
function KeyField({
  field,
  label,
  saved,
}: {
  field: "tmdbApiKey" | "mdblistApiKey" | "mediuxToken";
  label: string;
  saved: boolean;
}) {
  const qc = useQueryClient();
  const [key, setKey] = React.useState("");
  const save = useMutation({
    mutationFn: () =>
      api<IntegrationsStatus>("/api/settings/integrations", {
        method: "PUT",
        body: JSON.stringify({ [field]: key }),
      }),
    onSuccess: () => {
      setKey("");
      qc.invalidateQueries({ queryKey: ["integrations"] });
      qc.invalidateQueries({ queryKey: ["lists"] });
    },
  });
  return (
    <form
      className="space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (key) save.mutate();
      }}
    >
      <Label htmlFor={field}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={field}
          type="password"
          autoComplete="off"
          placeholder={saved ? "•••••••• (saved)" : label}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <Button type="submit" loading={save.isPending} disabled={!key}>
          Save
        </Button>
      </div>
      <ErrorNote error={save.error} />
      {save.isSuccess && !key && (
        <p className="flex items-center gap-2 text-sm text-success">
          <CheckCircle2 className="h-4 w-4" /> Saved
        </p>
      )}
    </form>
  );
}

export function TmdbTile(panel: Panel) {
  const { data, error } = useIntegrations();
  const saved = !!data?.tmdbConfigured;
  return (
    <AutomationTile
      {...panel}
      icon={Image}
      title="TMDb"
      short="Posters, film series, charts, studios and actors"
      status={saved ? `Key saved, posters in ${data.posterLanguages.join(", ")}` : ""}
      todo={!data ? "" : saved ? undefined : "Add a free key"}
      tag={data && !saved ? "Start here" : undefined}
      on={saved}
      error={error}
      about={
        <>
          <B>Most of MetaMagic’s matching runs on a TMDb key</B>: posters, film series, charts, and
          studio and actor collections. It’s free. <A href="https://www.themoviedb.org/settings/api">Get one on TMDb</A>.
        </>
      }
    >
      <KeyField field="tmdbApiKey" label="TMDb API key (v3)" saved={saved} />
      {data && <PosterLanguages status={data} />}
    </AutomationTile>
  );
}

export function MdblistTile(panel: Panel) {
  const { data, error } = useIntegrations();
  const saved = !!data?.mdblistConfigured;
  return (
    <AutomationTile
      {...panel}
      icon={Star}
      title="MDBList"
      short="Search lists, and more scores for Jellyfin badges"
      status={saved ? "Key saved" : ""}
      todo={!data ? "" : saved ? undefined : "Optional, add a free key"}
      on={saved}
      error={error}
      about={
        <>
          Optional, and free. Find your key at the bottom of{" "}
          <A href="https://mdblist.com/preferences/">your MDBList preferences</A>.
        </>
      }
    >
      <ul className="space-y-2 text-sm text-muted-foreground">
        <li>
          <B>Lists:</B> search MDBList, and follow the lists in your account, including the ones you
          added there from IMDb, Trakt or Letterboxd.
        </li>
        <li>
          <B>Scores:</B> IMDb and Rotten Tomatoes audience scores for your badges on Jellyfin.
        </li>
      </ul>
      <KeyField field="mdblistApiKey" label="MDBList API key" saved={saved} />
    </AutomationTile>
  );
}

export function MediuxTile(panel: Panel) {
  const { data, error } = useIntegrations();
  const saved = !!data?.mediuxTokenConfigured;
  return (
    <AutomationTile
      {...panel}
      icon={Layers}
      title="MediUX"
      short="Matching artwork sets, and importing one from its YAML"
      status={saved ? "Token saved" : "Works without a token"}
      on
      error={error}
      about={
        <>
          <B>You don’t need to set anything up.</B> To browse and apply sets, open a title, choose
          Change poster, then the MediUX tab.
        </>
      }
    >
      <section className="space-y-3">
        <div>
          <h3 className="font-medium">Import a set</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            On any <A href="https://mediux.io">mediux.io</A> set page, choose <B>Copy YAML</B> and paste it
            here.
          </p>
        </div>
        <MediuxImportPanel />
      </section>
      <section className="space-y-3 border-t border-border pt-6">
        <h3 className="font-medium">
          Your own token <span className="font-normal text-muted-foreground">(optional)</span>
        </h3>
        <KeyField field="mediuxToken" label="MediUX API token" saved={saved} />
      </section>
    </AutomationTile>
  );
}

/**
 * Which languages the TMDb poster tab offers. The first language and textless
 * posters are listed first; the rest follow in order as fallbacks.
 */
function PosterLanguages({ status }: { status: IntegrationsStatus }) {
  const qc = useQueryClient();
  const saved = status.posterLanguages.join(", ");
  const [text, setText] = React.useState(saved);
  const [textless, setTextless] = React.useState(status.posterIncludeTextless);
  React.useEffect(() => setText(saved), [saved]);
  React.useEffect(() => setTextless(status.posterIncludeTextless), [status.posterIncludeTextless]);

  const languages = text
    .split(/[\s,]+/)
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);
  const invalid = languages.filter((l) => !/^[a-z]{2}$/.test(l));
  const dirty =
    languages.join(",") !== status.posterLanguages.join(",") ||
    textless !== status.posterIncludeTextless;

  const save = useMutation({
    mutationFn: () =>
      api<IntegrationsStatus>("/api/settings/integrations", {
        method: "PUT",
        body: JSON.stringify({ posterLanguages: languages, posterIncludeTextless: textless }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["integrations"] });
      qc.invalidateQueries({ queryKey: ["artwork"] });
    },
  });

  return (
    <div className="space-y-1.5 rounded-2xl border border-border/60 bg-secondary/20 p-3">
      <Label htmlFor="poster-langs">TMDb poster languages</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="poster-langs"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="en"
          className="max-w-[14rem]"
        />
        <Check checked={textless} onChange={setTextless}>
          Include textless posters
        </Check>
        <Button
          size="sm"
          variant="outline"
          loading={save.isPending}
          disabled={!dirty || languages.length === 0 || invalid.length > 0}
          onClick={() => save.mutate()}
        >
          Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Two-letter language codes, the one you like best first, like <code>fr, en</code>. The TMDb
        tab starts with your first language and textless posters, then the others in order.
      </p>
      <ErrorNote
        error={invalid.length > 0 ? `Not a two-letter code: ${invalid.join(", ")}` : save.error}
      />
      {save.isSuccess && !dirty && <p className="text-xs text-success">Saved</p>}
    </div>
  );
}
