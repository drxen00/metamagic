"use client";

import * as React from "react";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConnectionStatus, ServerKind } from "@metamagic/shared";
import { MobileNavProvider } from "@/components/shell/mobile-nav";
import { ApiRequestError, pickedServer, setPickedServer } from "@/lib/api";
import { ServerContext } from "@/lib/use-server";

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(() => {
    // The server isn't connected (any more): find out what is.
    const onError = (err: Error) => {
      if (err instanceof ApiRequestError && err.status === 428) {
        void client.invalidateQueries({ queryKey: ["connection"] });
      }
    };
    const client: QueryClient = new QueryClient({
      queryCache: new QueryCache({ onError }),
      mutationCache: new MutationCache({ onError }),
      defaultOptions: {
        queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
      },
    });
    return client;
  });
  const [state, setState] = React.useState(() => ({ picked: pickedServer(), turn: 0 }));

  const switchServer = React.useCallback(
    (kind: ServerKind, status?: ConnectionStatus) => {
      const known = status ?? client.getQueryData<ConnectionStatus>(["connection", pickedServer()]);
      // Removed, not just out of date: an answer still on its way from the other server has nowhere to land.
      client.removeQueries();
      setPickedServer(kind);
      if (known) {
        const server = known.servers.find((s) => s.kind === kind);
        client.setQueryData<ConnectionStatus>(["connection", kind], { ...known, server });
      }
      setState((s) => ({ picked: kind, turn: s.turn + 1 }));
    },
    [client],
  );
  const value = React.useMemo(() => ({ ...state, switchServer }), [state, switchServer]);

  return (
    <ServerContext.Provider value={value}>
      <QueryClientProvider client={client}>
        <MobileNavProvider>{children}</MobileNavProvider>
      </QueryClientProvider>
    </ServerContext.Provider>
  );
}

/** The page. It starts over when you switch servers, so nothing from the other one stays on screen. */
export function PerServer({ children }: { children: React.ReactNode }) {
  const { turn } = React.useContext(ServerContext);
  return <React.Fragment key={turn}>{children}</React.Fragment>;
}
