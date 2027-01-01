export interface SnackbarRequest {
  message: string;
  action?: {
    label: string;
    onClick: () => void;
  };
  timeoutMs: number;
}

const FAILURE_TIMEOUT_MS = 6000;

let current = $state.raw<SnackbarRequest | null>(null);

export function showSnackbar(request: SnackbarRequest) {
  current = request;
}

export function showFailure(message: string) {
  showSnackbar({
    message,
    timeoutMs: FAILURE_TIMEOUT_MS
  });
}

/** Does nothing once a newer request took this one's place */
export function dismissSnackbar(request: SnackbarRequest) {
  if (current === request) {
    current = null;
  }
}

export function getSnackbar() {
  return current;
}
