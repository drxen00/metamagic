import { useQuery } from "@tanstack/react-query";
import type { ConnectionStatus, ServerKind } from "@metamagic/shared";
import { api } from "@/lib/api";

export const SERVER_NAMES: Record<ServerKind, string> = { plex: "Plex", jellyfin: "Jellyfin" };

/** Which media server is connected, and what it can do. Plex until that's known. */
export function useServer(options: { enabled?: boolean; refetchInterval?: number } = {}) {
  const { data: connection } = useQuery({
    queryKey: ["connection"],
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
