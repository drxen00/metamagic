"use client";

import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, KeyRound } from "lucide-react";
import { api } from "@/lib/api";
import { AutomationTile } from "@/components/rules/automation-tile";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/ui/error-note";
import { Input, Label } from "@/components/ui/input";
import type { Panel } from "./text";

export function PasswordTile(panel: Panel) {
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");

  const change = useMutation({
    mutationFn: () => {
      if (next !== confirm) throw new Error("The new passwords don’t match.");
      return api("/api/auth/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
    },
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setConfirm("");
    },
  });

  return (
    <AutomationTile
      {...panel}
      icon={KeyRound}
      title="Password"
      short="What you sign in to MetaMagic with"
      status="Set"
      on
      about="Change the password you use to sign in to MetaMagic."
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="pw-current">Current password</Label>
          <Input
            id="pw-current"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pw-next">New password</Label>
            <Input
              id="pw-next"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw-confirm">Confirm new password</Label>
            <Input
              id="pw-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
        </div>
        <ErrorNote error={change.error} />
        {change.isSuccess && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Password changed
          </p>
        )}
        <Button
          loading={change.isPending}
          disabled={!current || !next || !confirm}
          onClick={() => change.mutate()}
        >
          Change password
        </Button>
      </div>
    </AutomationTile>
  );
}
