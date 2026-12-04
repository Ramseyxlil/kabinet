// Mission control's data: TanStack Query over the admin API. Every page's data is cached, so moving
// between pages shows the last copy at once and refreshes it behind the scenes. A live event (Web
// PubSub) or a minute passing refreshes whatever is on screen.
import { QueryClient, keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "./auth";
import { onLive } from "./live";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      gcTime: 10 * 60_000,
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
      placeholderData: keepPreviousData,
      retry: (n, e) => n < 2 && !/reauth|signed in|403|401/i.test((e as Error).message),
    },
  },
});

let wired = false;
/** Live events refresh what is on screen, at most twice a second. */
export function wireLive(): void {
  if (wired) return;
  wired = true;
  let t: ReturnType<typeof setTimeout> | null = null;
  onLive(() => {
    if (t) return;
    t = setTimeout(() => {
      t = null;
      void queryClient.invalidateQueries({ type: "active" });
    }, 500);
  });
}

/** Retry everything that failed on the page. */
export const retryAll = () => void queryClient.refetchQueries({ type: "active" });

/** The same shape the sections have always used: data (null until loaded), error text, reload. */
export function useApiQuery<T>(path: string | null, extraKey: unknown[] = []) {
  const q = useQuery({
    queryKey: [path, ...extraKey],
    queryFn: () => api<T>(path!),
    enabled: !!path,
  });
  return {
    data: (q.data ?? null) as T | null,
    error: q.error ? (q.error as Error).message : null,
    reload: () => void q.refetch(),
    loading: q.isPending && !!path,
  };
}
