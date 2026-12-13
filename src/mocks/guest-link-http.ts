import { http, HttpResponse } from "msw";
import type { HttpRequestHandler } from "msw";

const LINK_TOKEN_SEGMENT = /\/(customer-visit-links|approver-property-links)\/:token(?=\/|$)/;

function withLinkBody(method: "get" | "post" | "put"): HttpRequestHandler {
  return (predicate, resolver, options) => {
    if (typeof predicate !== "string" || !LINK_TOKEN_SEGMENT.test(predicate)) {
      return http[method](predicate, resolver, options);
    }

    const access = predicate.replace(LINK_TOKEN_SEGMENT, "/$1/access");
    const address = method === "get" ? access + "/read" : access;
    const transport = method === "put" ? http.put : http.post;
    return transport(
      address,
      async (info) => {
        const input: unknown = await info.request
          .clone()
          .json()
          .catch(() => null);
        if (
          !input ||
          typeof input !== "object" ||
          !("token" in input) ||
          typeof input.token !== "string"
        ) {
          return new HttpResponse(null, { status: 400 });
        }
        // The mock fixture receives the fields from the wire envelope used by the actual API.
        const body = "payload" in input ? { body: JSON.stringify(input.payload) } : undefined;
        const request = body
          ? (new Request(info.request.url, {
              method: info.request.method,
              headers: info.request.headers,
              ...body,
            }) as typeof info.request)
          : info.request;
        return resolver({ ...info, request, params: { ...info.params, token: input.token } });
      },
      options,
    );
  };
}

export const guestLinkHttp = {
  ...http,
  get: withLinkBody("get"),
  post: withLinkBody("post"),
  put: withLinkBody("put"),
};
