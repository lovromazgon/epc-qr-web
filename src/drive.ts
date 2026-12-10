// Google Drive access for sync: sign-in through Google Identity Services and
// a few Drive v3 REST calls against the hidden, app-private appDataFolder.

// A public identifier, not a secret. Forks need their own OAuth client whose
// authorized JavaScript origins list the site they are served from.
const CLIENT_ID = "51149902368-4fk15qonghfj44sr20r8bqjer1nphla8.apps.googleusercontent.com";
const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const API = "https://www.googleapis.com";
const LINKED_KEY = "upn-epc-qr:drive-linked";
const TOKEN_KEY = "upn-epc-qr:drive-token";

interface TokenResponse {
  access_token: string;
  expires_in: number;
  error?: string;
  error_description?: string;
}

// Minimal typing for the parts of the GIS library used here.
declare const google: {
  accounts: {
    oauth2: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        prompt: string;
        callback: (response: TokenResponse) => void;
        error_callback: (error: { type: string }) => void;
      }): { requestAccessToken(): void };
      hasGrantedAllScopes(response: TokenResponse, scope: string): boolean;
    };
  };
};

/** Thrown when there is no valid access token; the user must sign in again. */
export class DriveAuthError extends Error {
  constructor() {
    super("Google sign-in expired.");
  }
}

const signInErrors: Record<string, string> = {
  // Happens when the first sign-in has to wait for the library to load.
  popup_failed_to_open: "Your browser blocked the Google sign-in window. Try again.",
  popup_closed: "Google sign-in was cancelled.",
};

let gisLoading: Promise<void> | undefined;

/**
 * Loads the Google sign-in library. Only called once the user opts into sync,
 * so the app makes no network requests otherwise.
 */
export function loadGoogleSignIn(): Promise<void> {
  gisLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoading = undefined;
      reject(new Error("Could not load Google sign-in."));
    };
    document.head.append(script);
  });
  return gisLoading;
}

/** Whether the user turned on sync on this device. */
export function isDriveLinked(): boolean {
  return localStorage.getItem(LINKED_KEY) === "1";
}

/** Whether there is an access token valid for at least another minute. */
export function hasDriveToken(): boolean {
  return accessToken() !== undefined;
}

function accessToken(): string | undefined {
  // Local storage, so new tabs reuse the token until it expires. GIS gives
  // browser-only apps no refresh token, so after ~1h the user signs in again.
  const saved: { token: string; expiresAt: number } | null = JSON.parse(
    localStorage.getItem(TOKEN_KEY) ?? "null",
  );
  if (saved === null || saved.expiresAt - 60_000 < Date.now()) return undefined;
  return saved.token;
}

/**
 * Opens Google's sign-in popup and links this device. Call it from a click
 * handler: browsers block popups that are not opened by a user gesture.
 */
export async function connectDrive(): Promise<void> {
  await loadGoogleSignIn();
  const response = await new Promise<TokenResponse>((resolve, reject) => {
    google.accounts.oauth2
      .initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPE,
        // Google's default re-shows the account chooser on every sign-in.
        prompt: "",
        callback: resolve,
        error_callback: (error) =>
          reject(new Error(signInErrors[error.type] ?? `Google sign-in failed (${error.type}).`)),
      })
      .requestAccessToken();
  });
  if (response.error !== undefined) {
    throw new Error(response.error_description ?? `Google sign-in failed (${response.error}).`);
  }
  // Google's consent screen lets the user untick individual permissions.
  if (!google.accounts.oauth2.hasGrantedAllScopes(response, SCOPE)) {
    throw new Error("Sync needs permission to store its data in your Google Drive.");
  }
  localStorage.setItem(
    TOKEN_KEY,
    JSON.stringify({ token: response.access_token, expiresAt: Date.now() + response.expires_in * 1000 }),
  );
  localStorage.setItem(LINKED_KEY, "1");
}

/**
 * Stops syncing on this device. The token is not revoked, because that would
 * revoke the app's access on the user's other devices too.
 */
export function disconnectDrive(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(LINKED_KEY);
}

async function driveFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = accessToken();
  if (token === undefined) throw new DriveAuthError();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(API + path, { ...init, headers });
  if (response.status === 401) {
    localStorage.removeItem(TOKEN_KEY);
    throw new DriveAuthError();
  }
  // Another device may have deleted the file already.
  const alreadyGone = init.method === "DELETE" && response.status === 404;
  if (!response.ok && !alreadyGone) {
    throw new Error(`Google Drive request failed (${response.status}).`);
  }
  return response;
}

/** Lists the app folder as a file name → file id map. */
export async function listFiles(): Promise<Map<string, string>> {
  const query = new URLSearchParams({
    spaces: "appDataFolder",
    // Drive allows duplicate names. Oldest first, so the map keeps the newest.
    orderBy: "createdTime",
    // ponytail: one page caps sync at ~1000 invoices; follow nextPageToken past that.
    pageSize: "1000",
    fields: "files(id,name)",
  });
  const response = await driveFetch(`/drive/v3/files?${query}`);
  const body: { files: { id: string; name: string }[] } = await response.json();
  return new Map(body.files.map((file) => [file.name, file.id]));
}

export async function downloadFile(fileId: string): Promise<Blob> {
  const response = await driveFetch(`/drive/v3/files/${fileId}?alt=media`);
  return response.blob();
}

export async function createFile(name: string, content: Blob): Promise<void> {
  const boundary = crypto.randomUUID();
  const metadata = JSON.stringify({ name, parents: ["appDataFolder"] });
  const contentType = content.type !== "" ? content.type : "application/octet-stream";
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
    content,
    `\r\n--${boundary}--`,
  ]);
  await driveFetch("/upload/drive/v3/files?uploadType=multipart", {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
}

export async function updateFile(fileId: string, content: Blob): Promise<void> {
  await driveFetch(`/upload/drive/v3/files/${fileId}?uploadType=media`, {
    method: "PATCH",
    body: content,
  });
}

export async function deleteFile(fileId: string): Promise<void> {
  await driveFetch(`/drive/v3/files/${fileId}`, { method: "DELETE" });
}
