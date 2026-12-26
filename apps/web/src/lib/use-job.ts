import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { JobStatus } from "@metamagic/shared";
import { ApiRequestError, api } from "./api";

/** Follows a background job until it ends. */
export function useJob<T = unknown>(jobId: string | null): JobStatus<T> | undefined {
  const qc = useQueryClient();
  const queryKey = ["job", jobId];
  const { data } = useQuery({
    queryKey,
    queryFn: () =>
      api<JobStatus<T>>(`/api/jobs/${jobId}`).catch((err: unknown) => {
        // Jobs live in the server's memory, so after a restart it no longer knows this one.
        if (!(err instanceof ApiRequestError) || err.status !== 404) throw err;
        return {
          id: jobId!,
          kind: "",
          results: [],
          log: [],
          ...qc.getQueryData<JobStatus<T>>(queryKey),
          status: "error" as const,
          current: undefined,
          error: "MetaMagic restarted before this was finished. Start it again to do the rest.",
        };
      }),
    enabled: !!jobId,
    refetchInterval: (q) => (!q.state.data || q.state.data.status === "running" ? 1000 : false),
  });
  return data;
}
