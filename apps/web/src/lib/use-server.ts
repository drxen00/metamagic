import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { ConnectionStatus, ServerKind } from "@metamagic/shared";
import { api } from "@/lib/api";

export const SERVER_NAMES: Record<ServerKind, string> = { plex: "Plex", jellyfin: "Jellyfin" };

export const ServerContext = React.createContext<{
  picked?: ServerKind;
  /** Goes up with every switch. */
  turn: number;
  switchServer: (kind: ServerKind, status?: ConnectionStatus) => void;
}>({ turn: 0, switchServer: () => {} });

/** Work on the other server: the page starts over with that one. Pass the connections if they just changed. */
export const useSwitchServer = () => React.useContext(ServerContext).switchServer;

/** Which media server this tab works on, and what it can do. Plex until that's known. */
export function useServer(options: { enabled?: boolean; refetchInterval?: number } = {}) {
  const { picked } = React.useContext(ServerContext);
  const { data: connection } = useQuery({
    queryKey: ["connection", picked],
    queryFn: () => api<ConnectionStatus>("/api/settings/connection"),
    ...options,
  });
  const kind = connection?.server?.kind ?? "plex";
  return {
    connection,
    kind,
    name: SERVER_NAMES[kind],
    /** Making and filling collections. Not on Jellyfin yet. */
    collections: kind === "plex",
  };
}
