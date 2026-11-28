const API_BASE_URL = import.meta.env.VITE_API_URL ?? ""

export type ApiResponse<T> = Response & { data: T }

type ApiFetchOptions = RequestInit & {
  responseType?: "json" | "blob" | "text" | "arrayBuffer" | "formData"
}

export async function apiFetch<T = unknown>(
  input: RequestInfo | URL,
  options: ApiFetchOptions = {}
): Promise<ApiResponse<T>> {
  const url =
    typeof input === "string" && input.startsWith("/")
      ? `${API_BASE_URL}${input}`
      : input
  const { responseType = "json", ...requestOptions } = options
  const response = await fetch(url, requestOptions)
  const data = (await response[responseType]()) as T
  const parsedResponse = Object.assign(
    new Response(null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    }),
    { data }
  ) as ApiResponse<T>

  if (!response.ok) {
    throw parsedResponse
  }

  return parsedResponse
}
