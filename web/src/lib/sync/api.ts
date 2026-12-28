// Appels au serveur. Adresse lue au build (VITE_API_URL, publique) ; vide = mode sans serveur.

let baseUrl = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '');

export function apiUrlConfigured(): boolean {
  return baseUrl.length > 0;
}

// Réservé aux tests : permet de viser un serveur simulé.
export function configureApiForTests(url: string): void {
  baseUrl = url.replace(/\/+$/, '');
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Serveur : réponse ${status}`);
    this.status = status;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT';
  /** Jeton de session (Authorization: Bearer). */
  token?: string;
  /** Clé du lien personnel vers le tableau de bord (X-Admin-Key). */
  adminKey?: string;
  body?: unknown;
  timeoutMs?: number;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (!baseUrl) throw new ApiError(0);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);
  try {
    const headers: Record<string, string> = {};
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.adminKey) headers['X-Admin-Key'] = options.adminKey;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(baseUrl + path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
    if (!response.ok) throw new ApiError(response.status);
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}
