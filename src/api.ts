import type { DashboardResponse, ErrorResponse } from '../shared/types';

export async function fetchDashboard(
  params: { service: string; days: number },
  signal?: AbortSignal,
): Promise<DashboardResponse> {
  const search = new URLSearchParams({ service: params.service, days: String(params.days) });
  const response = await fetch(`/api/dashboard?${search.toString()}`, { signal });

  if (!response.ok) {
    let message = `The API answered ${response.status}`;
    try {
      const body = (await response.json()) as ErrorResponse;
      if (body?.message) message = body.message;
    } catch {
      // Keep the status message when the body is not JSON.
    }
    throw new Error(message);
  }

  return (await response.json()) as DashboardResponse;
}
