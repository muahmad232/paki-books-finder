const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
export const apiUrl = (path: string) => `${base}${path}`;
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(apiUrl(path), options);
  if (!response.ok) {
    const message =
      response.status === 429
        ? "A few too many requests. Please wait a minute before trying again."
        : response.status === 404
          ? "This search has expired. Start a fresh search to check the shelves again."
          : response.status === 400
            ? "Please check your search, filters and selected bookstores."
            : response.status === 413
              ? "This book list or its results are too large. Try fewer books or bookstores."
              : "We couldn’t reach the search service. Please try again shortly.";
    throw new ApiError(message, response.status);
  }
  return response.json() as Promise<T>;
}
