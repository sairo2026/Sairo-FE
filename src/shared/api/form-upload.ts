export type UploadProgress = (loaded: number, total: number) => void;

export function sendFormUpload(
  path: string,
  body: FormData,
  headers: Headers,
  signal: AbortSignal,
  onProgress: UploadProgress,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }

    const request = new XMLHttpRequest();
    const abort = () => request.abort();

    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded, event.total);
    });
    request.addEventListener("loadend", () => signal.removeEventListener("abort", abort));
    request.addEventListener("abort", () => reject(signal.reason));
    request.addEventListener("error", () => reject(new TypeError("Upload request failed")));
    request.addEventListener("load", () => {
      if (request.status === 0) {
        reject(new TypeError("Upload response is unavailable"));
        return;
      }
      const responseHeaders = new Headers();
      for (const line of request.getAllResponseHeaders().split(/\r?\n/)) {
        const separator = line.indexOf(":");
        if (separator > 0) {
          responseHeaders.append(line.slice(0, separator), line.slice(separator + 1).trim());
        }
      }
      const hasBody = ![204, 205, 304].includes(request.status);
      resolve(
        new Response(hasBody ? request.response : null, {
          status: request.status,
          statusText: request.statusText,
          headers: responseHeaders,
        }),
      );
    });

    request.open("POST", path);
    request.responseType = "arraybuffer";
    request.withCredentials = true;
    headers.forEach((value, key) => request.setRequestHeader(key, value));
    signal.addEventListener("abort", abort, { once: true });
    try {
      request.send(body);
    } catch (error) {
      signal.removeEventListener("abort", abort);
      reject(error);
    }
  });
}
